package dev.surge.common.tracing;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.StandardEnvironment;

/** A blank or missing Zipkin endpoint switches the Zipkin span export off instead of letting it fail every few seconds. */
class ZipkinExportGateTest {

    private static final String ENDPOINT = "management.tracing.export.zipkin.endpoint";
    private static final String ENABLED = "management.tracing.export.zipkin.enabled";

    private static StandardEnvironment environment(String... keyValues) {
        Map<String, Object> properties = new HashMap<>();
        for (int i = 0; i < keyValues.length; i += 2) {
            properties.put(keyValues[i], keyValues[i + 1]);
        }
        StandardEnvironment environment = new StandardEnvironment();
        environment.getPropertySources().addLast(new MapPropertySource("test", properties));
        new ZipkinExportGate().postProcessEnvironment(environment, null);
        return environment;
    }

    @Test
    void aBlankEndpointSwitchesTheExportOff() {
        for (String blank : new String[] {"", "   "}) {
            assertThat(environment(ENDPOINT, blank).getProperty(ENABLED)).as("'%s'", blank).isEqualTo("false");
        }
    }

    /** Boot's own default would be http://localhost:9411, which nothing in this stack listens on. */
    @Test
    void noEndpointAtAllAlsoSwitchesItOff() {
        assertThat(environment().getProperty(ENABLED)).isEqualTo("false");
    }

    /** Placeholders resolve first: SURGE_ZIPKIN_ENDPOINT unset leaves ${SURGE_ZIPKIN_ENDPOINT:} blank. */
    @Test
    void anUnsetPlaceholderCountsAsBlank() {
        assertThat(environment(ENDPOINT, "${SURGE_ZIPKIN_ENDPOINT_FOR_THIS_TEST_ONLY:}").getProperty(ENABLED))
                .isEqualTo("false");
    }

    @Test
    void anEndpointLeavesTheExportToBoot() {
        StandardEnvironment environment = environment(ENDPOINT, "http://zipkin:9411/api/v2/spans");
        assertThat(environment.getProperty(ENABLED)).isNull();
        assertThat(environment.getPropertySources().contains(ZipkinExportGate.SOURCE)).isFalse();
    }

    /** Only a default: an explicit setting anywhere (an environment variable, the config server) still wins. */
    @Test
    void anExplicitSettingWins() {
        assertThat(environment(ENDPOINT, "", ENABLED, "true").getProperty(ENABLED)).isEqualTo("true");
    }

    @Test
    void itIsRegisteredForEveryApplicationWithCommon() throws IOException {
        boolean registered = false;
        for (URL url : Collections.list(getClass().getClassLoader().getResources("META-INF/spring.factories"))) {
            try (InputStream in = url.openStream()) {
                String factories = new String(in.readAllBytes(), StandardCharsets.UTF_8);
                registered |= factories.contains("org.springframework.boot.EnvironmentPostProcessor=")
                        && factories.contains(ZipkinExportGate.class.getName());
            }
        }
        assertThat(registered).isTrue();
    }
}
