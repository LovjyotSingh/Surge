# syntax=docker/dockerfile:1
# Build context: repo root. Base images pinned by digest, like docker/service.Dockerfile (Dependabot bumps both).
# Build stage: the official Maven image (Maven 3.9.16, the version .mvn/wrapper/maven-wrapper.properties pins, on
# Temurin 25). Maven is already installed, so the build downloads nothing from Ubuntu's archive or the wrapper's
# mirror (an Ubuntu archive outage once failed every Java image build on apt-get).
FROM maven:3.9.16-eclipse-temurin-25-noble@sha256:93b8a14ea2f412782e4e842651273b4d903e35cc496284f178fbbe2d67d00976 AS build
WORKDIR /src
COPY . .
# CI moves the Maven repository its backend job cached into .m2-seed in the context, so the parallel image builds do
# not all download from Maven Central; elsewhere there is none and Maven downloads as usual.
RUN --mount=type=cache,id=surge-m2-repository,target=/root/.m2/repository,sharing=shared \
    if [ -d .m2-seed ]; then cp -a .m2-seed/. /root/.m2/repository/ && rm -rf .m2-seed; fi \
    && mvn -B -q -DskipTests \
        -Daether.syncContext.named.factory=file-lock -Daether.syncContext.named.nameMapper=file-gav \
        -pl tools/loadtest -am package \
    && cp tools/loadtest/target/loadtest.jar /tmp/loadtest.jar

FROM eclipse-temurin:25.0.5_8-jre-noble@sha256:e3b6f7887a50f20d8f07abf279d8a81a5953fb398a9555bd9edd56b9bd15968c
RUN groupadd --system --gid 10001 surge \
    && useradd --system --uid 10001 --gid 10001 --no-create-home --home-dir /nonexistent \
        --shell /usr/sbin/nologin surge \
    && mkdir -p /app/reports && chown 10001:10001 /app/reports
WORKDIR /app
COPY --from=build /tmp/loadtest.jar /app/loadtest.jar
USER 10001:10001
ENTRYPOINT ["java", "-jar", "/app/loadtest.jar", "--out", "/app/reports"]
