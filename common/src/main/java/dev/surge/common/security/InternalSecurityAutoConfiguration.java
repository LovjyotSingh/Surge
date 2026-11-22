package dev.surge.common.security;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.core.env.Environment;
import org.springframework.core.io.ResourceLoader;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.server.resource.web.BearerTokenResolver;
import org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.www.BasicAuthenticationFilter;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;

/**
 * The zero-trust chain every servlet service gets once it adds the security starters and sets
 * {@code surge.internal-identity.enforce=true}: stateless, no CSRF/session/form login, and every request needs
 * a verified {@code X-Surge-Identity} (the gateway sends an anonymous one for public routes). {@code Authorization}
 * and {@code X-User-*} are never read, with one exception: HTTP Basic, read on {@code /actuator/**} only and
 * authenticating only the {@link MetricsScrapeUser}. Rules:
 * <ol>
 *   <li>{@code /actuator/health/**} open, and error dispatches open (they only render an already-decided error);</li>
 *   <li>{@code /actuator/prometheus} only for the scrape user: it needs the authority {@value MetricsScrapeUser#AUTHORITY},
 *       which only HTTP Basic for the scrape user grants (role converters cannot produce it, so no token has it);</li>
 *   <li>every other {@code /actuator/**} endpoint denied, the scrape user included;</li>
 *   <li>every {@link SurgeAccessRules} bean, in order;</li>
 *   <li>anything else: denied, whoever asks (deny by default). A path or method no rule names, such as
 *       {@code HEAD}/{@code OPTIONS} on a GET-only rule, is 401/403 here and never reaches MVC.</li>
 * </ol>
 * Ordered before Boot's security auto-configuration, which then backs off (no default chain, no generated password).
 */
@AutoConfiguration(beforeName = {
        "org.springframework.boot.security.autoconfigure.SecurityAutoConfiguration",
        "org.springframework.boot.security.autoconfigure.UserDetailsServiceAutoConfiguration",
        "org.springframework.boot.security.autoconfigure.web.servlet.ServletWebSecurityAutoConfiguration",
        "org.springframework.boot.security.autoconfigure.actuate.web.servlet.ManagementWebSecurityAutoConfiguration",
        "org.springframework.boot.security.oauth2.server.resource.autoconfigure.servlet.OAuth2ResourceServerAutoConfiguration"})
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@ConditionalOnClass({SecurityFilterChain.class, HttpSecurity.class, JwtDecoder.class, BearerTokenResolver.class})
@ConditionalOnProperty(prefix = "surge.internal-identity", name = "enforce", havingValue = "true")
@EnableConfigurationProperties(InternalIdentityProperties.class)
@EnableWebSecurity
public class InternalSecurityAutoConfiguration {

    @Bean
    InternalTokenVerifier internalTokenVerifier(InternalIdentityProperties properties, Environment environment,
            ResourceLoader resourceLoader) {
        String audience = environment.getProperty("spring.application.name");
        if (audience == null || audience.isBlank()) {
            throw new IllegalStateException("spring.application.name must be set: internal identity tokens are "
                    + "checked against it as their audience");
        }
        SurgeEnv env = SurgeEnv.from(environment);
        return new InternalTokenVerifier(
                InternalKeys.loadVerificationKeys(properties.getJwksLocation(), env, resourceLoader),
                properties.getAllowedIssuers(), audience);
    }

    /** Also a bean so Boot's resource-server and in-memory-user auto-configuration see a decoder and back off. */
    @Bean
    InternalJwtDecoder internalIdentityJwtDecoder(InternalTokenVerifier verifier) {
        return new InternalJwtDecoder(verifier);
    }

    /** Refuses to start in prod with a configured password shorter than 24 characters (see the class). */
    @Bean
    MetricsScrapeUser metricsScrapeUser(Environment environment) {
        return MetricsScrapeUser.from(environment);
    }

    @Bean
    SecurityFilterChain internalIdentitySecurityFilterChain(HttpSecurity http, InternalJwtDecoder decoder,
            ObjectProvider<SurgeAccessRules> accessRules, MetricsScrapeUser scrapeUser) throws Exception {
        InternalSecurityProblemHandlers problems = new InternalSecurityProblemHandlers();
        return http
                .csrf(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .exceptionHandling(ex -> ex.authenticationEntryPoint(problems).accessDeniedHandler(problems))
                .oauth2ResourceServer(oauth -> oauth
                        .bearerTokenResolver(new InternalIdentityTokenResolver())
                        .authenticationEntryPoint(problems)
                        .accessDeniedHandler(problems)
                        .jwt(jwt -> jwt.decoder(decoder).jwtAuthenticationConverter(
                                new InternalIdentityAuthenticationConverter(decoder.verifier().audience()))))
                // HTTP Basic is not enabled as a login: this filter reads it on /actuator/** only, for the scrape user
                .addFilterAfter(new ScrapeBasicAuthenticationFilter(scrapeUser, problems),
                        BearerTokenAuthenticationFilter.class)
                .authorizeHttpRequests(rules -> {
                    rules.dispatcherTypeMatchers(DispatcherType.ERROR).permitAll();
                    rules.requestMatchers("/actuator/health", "/actuator/health/**").permitAll();
                    rules.requestMatchers("/actuator/prometheus").hasAuthority(MetricsScrapeUser.AUTHORITY);
                    // info and anything else exposed: no caller, the scrape user included
                    rules.requestMatchers("/actuator", "/actuator/**").denyAll();
                    accessRules.orderedStream().forEach(r -> r.configure(rules));
                    rules.anyRequest().denyAll();
                })
                .build();
    }

    /**
     * HTTP Basic for {@link MetricsScrapeUser}, applied to {@code /actuator/**} requests only. A wrong password is
     * 401 through the problem handler; a right one earns the {@code metrics:scrape} authority and nothing else (no identity,
     * so every identity-based rule still refuses it).
     */
    static final class ScrapeBasicAuthenticationFilter extends BasicAuthenticationFilter {

        private static final RequestMatcher ACTUATOR = PathPatternRequestMatcher.withDefaults().matcher("/actuator/**");

        ScrapeBasicAuthenticationFilter(MetricsScrapeUser scrapeUser, InternalSecurityProblemHandlers problems) {
            super(authenticationManager(scrapeUser), problems);
        }

        private static AuthenticationManager authenticationManager(MetricsScrapeUser scrapeUser) {
            return authentication -> {
                Object credentials = authentication.getCredentials();
                if (!(authentication instanceof UsernamePasswordAuthenticationToken)
                        || !scrapeUser.matches(authentication.getName(),
                                credentials == null ? null : credentials.toString())) {
                    throw new BadCredentialsException("Bad credentials");
                }
                return UsernamePasswordAuthenticationToken.authenticated(authentication.getName(), null,
                        List.of(new SimpleGrantedAuthority(MetricsScrapeUser.AUTHORITY)));
            };
        }

        @Override
        protected boolean shouldNotFilter(HttpServletRequest request) {
            return !ACTUATOR.matches(request);
        }
    }
}
