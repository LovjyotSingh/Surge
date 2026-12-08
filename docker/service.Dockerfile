# syntax=docker/dockerfile:1
# One image recipe for every Spring service (plan D7). Build context: the repo root.
#
#   docker build -f docker/service.Dockerfile --build-arg MODULE=booking-service --build-arg PORT=8081 .
#
# MODULE is the Maven module directory (booking-service, auth-service, catalog-service, payment-service,
# notification-service, gateway, discovery, config-server); PORT is its server.port, used by the health check.
#
# Base images are pinned by digest (SEC-17); Dependabot (docker ecosystem, directory /docker) bumps tag and digest.

# Build stage: the official Maven image (Maven 3.9.16, the version .mvn/wrapper/maven-wrapper.properties pins, on
# Temurin 25). Maven is already installed, so the build downloads nothing from Ubuntu's archive or the wrapper's
# mirror (an Ubuntu archive outage once failed every Java image build on apt-get).
FROM maven:3.9.16-eclipse-temurin-25-noble@sha256:93b8a14ea2f412782e4e842651273b4d903e35cc496284f178fbbe2d67d00976 AS build
WORKDIR /src

# Every module's pom must be present for the reactor (-pl … -am); .dockerignore keeps target/, web/, docs and
# secrets out of the context. This layer is identical for all eight images.
COPY . .

ARG MODULE
# -DskipTests, never -Dmaven.test.skip: the services' test classpath needs common's test-jar, which is only built
# when test sources are compiled. The local repository is a BuildKit cache shared by the parallel builds; the
# resolver's file locks keep concurrent downloads of the same artifact safe. CI moves the Maven repository its backend
# job cached into .m2-seed in the context, so the parallel image builds do not all download from Maven Central;
# elsewhere there is none and Maven downloads as usual.
RUN --mount=type=cache,id=surge-m2-repository,target=/root/.m2/repository,sharing=shared \
    set -eu; \
    if [ -z "${MODULE:-}" ]; then echo "MODULE build arg is required" >&2; exit 1; fi; \
    if [ -d .m2-seed ]; then cp -a .m2-seed/. /root/.m2/repository/; rm -rf .m2-seed; fi; \
    mvn -B -q -DskipTests \
        -Daether.syncContext.named.factory=file-lock -Daether.syncContext.named.nameMapper=file-gav \
        -pl "${MODULE}" -am package; \
    jars=$(find "${MODULE}/target" -maxdepth 1 -name '*.jar' \
        ! -name '*-sources.jar' ! -name '*-tests.jar' ! -name '*-javadoc.jar'); \
    if [ "$(printf '%s\n' "$jars" | grep -c .)" -ne 1 ]; then \
        echo "expected exactly one jar in ${MODULE}/target, found: $jars" >&2; exit 1; \
    fi; \
    cp "$jars" /tmp/app.jar; \
    java -Djarmode=tools -jar /tmp/app.jar extract --layers --launcher --destination /tmp/extracted

FROM eclipse-temurin:25.0.5.1_2-jre-noble@sha256:22979b66470fe2b26bfe2716793388ddcc131cc6965772f1d0383c8154138fdd
ARG PORT
RUN if [ -z "${PORT:-}" ]; then echo "PORT build arg is required" >&2; exit 1; fi; \
    groupadd --system --gid 10001 surge \
    && useradd --system --uid 10001 --gid 10001 --no-create-home --home-dir /nonexistent \
        --shell /usr/sbin/nologin surge \
    # The only place the app may write besides /tmp (compose mounts a named volume here, e.g. notification's audit
    # log); a new volume copies this owner, so uid 10001 can write it with a read-only root file system.
    && mkdir -p /var/lib/surge/audit && chown -R 10001:10001 /var/lib/surge
WORKDIR /app
# Owned by root and not writable by the app user: a compromised process cannot rewrite its own code.
COPY --from=build /tmp/extracted/dependencies/ ./
COPY --from=build /tmp/extracted/spring-boot-loader/ ./
COPY --from=build /tmp/extracted/snapshot-dependencies/ ./
COPY --from=build /tmp/extracted/application/ ./
ENV HEALTH_PORT=${PORT}
EXPOSE ${PORT}
USER 10001:10001
# The JRE image has no curl or wget: bash's /dev/tcp asks /actuator/health (open without a token, status only).
HEALTHCHECK --interval=10s --timeout=5s --start-period=120s --start-interval=3s --retries=6 \
    CMD ["bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/${HEALTH_PORT} && printf 'GET /actuator/health HTTP/1.0\\r\\nHost: localhost\\r\\n\\r\\n' >&3 && grep -q '\"status\":\"UP\"' <&3"]
# Replaces the base image's /__cacert_entrypoint.sh (it may write to the JDK trust store; nothing here needs it).
ENTRYPOINT ["java", "org.springframework.boot.loader.launch.JarLauncher"]
