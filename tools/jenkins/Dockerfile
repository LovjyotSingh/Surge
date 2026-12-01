# syntax=docker/dockerfile:1
# The local Jenkins (compose.jenkins.yaml): the Jenkins LTS image plus the three command line tools the Jenkinsfile
# needs (docker, kubectl, kind) and a fixed set of plugins. Build context: tools/jenkins.
#
# Every download is checked against a SHA-256 written next to it, and the base image is pinned by digest
# (Dependabot, docker ecosystem, directory /tools/jenkins, proposes new tags and digests).
FROM jenkins/jenkins:2.580.3-lts-jdk21@sha256:161ec15b027ea80911256552191034bf2aaede1aa39dd06ca1fef60d9b585be5

# Root only for the installs below; the last instruction switches back to the jenkins user.
USER root

# Every download below is the linux/amd64 build (an x86-64 host or Docker Desktop on one). An arm64 host needs the arm64
# URLs and their own checksums.
# Docker CLI: the static client from download.docker.com, version of the daemon this was built against (29.9.3). Docker
# publishes no checksum file for it, so this SHA-256 was COMPUTED from the downloaded file on 2026-12-01, not taken
# from a publisher. It pins the bytes: a different file under the same URL fails the build.
# kubectl: v1.36.7, one minor behind the kind node (v1.37.0), which kubectl supports. The SHA-256 is the one dl.k8s.io
# publishes next to the binary (kubectl.sha256).
# kind: v0.33.0, the SHA-256 is the one kind.sigs.k8s.io publishes (kind-linux-amd64.sha256sum).
ARG DOCKER_VERSION=29.9.3
ARG DOCKER_SHA256=3fb5d1f13014c18cc54945bc177c58a9056a482dada031e17d12cf2e6922c973
ARG KUBECTL_VERSION=v1.36.7
ARG KUBECTL_SHA256=b08f96b43904747897fe569b3c51056b00ddfc67847f6db1bf9fe0c9583a2d26
ARG KIND_VERSION=v0.33.0
ARG KIND_SHA256=aee6151561422756b764a4ae28e7f44cda5af5a9eead3cc9985112b1de8d8e0d
RUN set -eux; \
    cd /tmp; \
    curl -fsSL -o docker.tgz "https://download.docker.com/linux/static/stable/x86_64/docker-${DOCKER_VERSION}.tgz"; \
    echo "${DOCKER_SHA256}  docker.tgz" | sha256sum -c -; \
    tar -xzf docker.tgz --strip-components=1 -C /usr/local/bin docker/docker; \
    curl -fsSL -o /usr/local/bin/kubectl "https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/amd64/kubectl"; \
    echo "${KUBECTL_SHA256}  /usr/local/bin/kubectl" | sha256sum -c -; \
    curl -fsSL -o /usr/local/bin/kind "https://kind.sigs.k8s.io/dl/${KIND_VERSION}/kind-linux-amd64"; \
    echo "${KIND_SHA256}  /usr/local/bin/kind" | sha256sum -c -; \
    chmod 0755 /usr/local/bin/kubectl /usr/local/bin/kind /usr/local/bin/docker; \
    rm -f docker.tgz; \
    # The Maven cache volume (compose.jenkins.yaml) is created from this directory, so it starts owned by jenkins.
    mkdir -p /var/maven-cache && chown jenkins:jenkins /var/maven-cache

# Plugins (plugins.txt): only the nine top-level plugins are pinned. jenkins-plugin-cli also installs their dependencies,
# and those resolve to the newest versions compatible with Jenkins 2.580.3 at build time, so a rebuild on another day can
# differ in them.
COPY --chown=jenkins:jenkins plugins.txt /usr/share/jenkins/ref/plugins.txt
RUN jenkins-plugin-cli --plugin-file /usr/share/jenkins/ref/plugins.txt

# A local run clones file:///repo, a repository the jenkins user does not own (it is a read-only mount of your
# checkout). Git refuses that unless the directory is listed; it names the .git directory.
RUN git config --system --add safe.directory /repo/.git

# docker buildx: the static client above has no BuildKit front end, and `docker build` needs it. Version v0.39.1, with
# the SHA-256 that its release publishes (checksums.txt).
ARG BUILDX_VERSION=v0.39.1
ARG BUILDX_SHA256=903090816da68f8bc1a2ff5346dd163a5adacfce4548d003c75df42cd47a9bf4
RUN set -eux; \
    mkdir -p /usr/local/lib/docker/cli-plugins; \
    curl -fsSL -o /usr/local/lib/docker/cli-plugins/docker-buildx \
        "https://github.com/docker/buildx/releases/download/${BUILDX_VERSION}/buildx-${BUILDX_VERSION}.linux-amd64"; \
    echo "${BUILDX_SHA256}  /usr/local/lib/docker/cli-plugins/docker-buildx" | sha256sum -c -; \
    chmod 0755 /usr/local/lib/docker/cli-plugins/docker-buildx

# Configuration as Code: the security realm, the executors and the `surge` job (casc.yaml reads SURGE_REPO_URL and
# SURGE_BRANCH from the environment and the admin password from the Docker secret jenkins_admin_password).
COPY --chown=jenkins:jenkins casc.yaml /usr/share/jenkins/casc.yaml
ENV CASC_JENKINS_CONFIG=/usr/share/jenkins/casc.yaml

USER jenkins
