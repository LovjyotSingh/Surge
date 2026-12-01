// The Surge pipeline for the local Jenkins (compose.jenkins.yaml). It runs what .github/workflows/ci.yml runs, then does
// what CI cannot: it deploys the images it just built to a throwaway kind cluster and smoke-tests them there.
//
//   Stage                   Mirrors
//   1 Preflight             (Jenkins only) stops early when the machine could not hold the run
//   2 Backend               ci.yml job "backend": mvn verify, Testcontainers against the host's Docker
//   3 Web                   ci.yml job "web": npm ci, Vitest, build, the Grafana dashboard checks
//   4 Images                ci.yml job "images", step Build: the same 11 images, built the same way
//   5 Image scan            ci.yml job "images", step Trivy: HIGH and CRITICAL with a fix, exit 1, no ignore file
//   6 Kubernetes manifests  ci.yml job "kubernetes": scripts/k8s/validate.sh
//   7 Deploy to kind        (Jenkins only) scripts/k8s/up.sh and deploy.sh on the cluster surge-ci
//   8 Smoke on kind         (Jenkins only) scripts/k8s/smoke.sh: the end-to-end checks of tools/smoke
//
// NOT mirrored, left to GitHub Actions: the Compose checks (ci.yml job "compose": config, published ports, the
// production overlay), the config-repo secret check, the CodeQL analysis, and security.yml (OSV and npm audit, the
// Trivy file system, secret and misconfiguration scans). They need no cluster and gain nothing from running twice.
//
// One build at a time, and one kind cluster at a time (D7): the backend tests start many containers and the cluster
// needs memory too, so stage 7 starts only after stage 2 has finished, and the post section removes the cluster.
// Every stage runs on the committed branch only: the job checks out the branch, never a working tree.

// The 11 images of ci.yml's matrix (job "images"): name, Dockerfile, build context, Maven module and port (Spring only).
def images = [
    [name: 'config-server',        dockerfile: 'docker/service.Dockerfile', context: '.',   module: 'config-server',        port: '8888'],
    [name: 'discovery',            dockerfile: 'docker/service.Dockerfile', context: '.',   module: 'discovery',            port: '8761'],
    [name: 'auth-service',         dockerfile: 'docker/service.Dockerfile', context: '.',   module: 'auth-service',         port: '8082'],
    [name: 'booking-service',      dockerfile: 'docker/service.Dockerfile', context: '.',   module: 'booking-service',      port: '8081'],
    [name: 'catalog-service',      dockerfile: 'docker/service.Dockerfile', context: '.',   module: 'catalog-service',      port: '8083'],
    [name: 'payment-service',      dockerfile: 'docker/service.Dockerfile', context: '.',   module: 'payment-service',      port: '8084'],
    [name: 'notification-service', dockerfile: 'docker/service.Dockerfile', context: '.',   module: 'notification-service', port: '8086'],
    [name: 'gateway',              dockerfile: 'docker/service.Dockerfile', context: '.',   module: 'gateway',              port: '8085'],
    [name: 'web',                  dockerfile: 'web/Dockerfile',            context: 'web', module: '',                     port: ''],
    [name: 'loadtest',             dockerfile: 'tools/loadtest/Dockerfile', context: '.',   module: '',                     port: ''],
    [name: 'smoke',                dockerfile: 'tools/smoke/Dockerfile',    context: '.',   module: '',                     port: '']
]

pipeline {
    agent any

    options {
        timestamps()
        disableConcurrentBuilds()
        timeout(time: 90, unit: 'MINUTES')
        buildDiscarder(logRotator(numToKeepStr: '10'))
        // Preflight checks the branch out once; every stage then works in that one workspace.
        skipDefaultCheckout(true)
    }

    environment {
        // The throwaway cluster. up.sh, deploy.sh, smoke.sh and down.sh all read these (scripts/k8s/lib.sh).
        SURGE_KIND_CLUSTER = 'surge-ci'
        SURGE_KIND_CONFIG = 'k8s/kind/cluster-ci.yaml'
        // This job runs in a container: join the Docker network "kind" and use the internal kubeconfig (lib.sh).
        SURGE_KIND_INTERNAL = '1'
        SURGE_IMAGE_TAG = "jenkins-${BUILD_NUMBER}"
        // Same Trivy as ci.yml (trivy-action v0.36.0 runs v0.70.0), as the image it is published as. No Dependabot ecosystem
        // reads a Jenkinsfile: this image and the Maven image of the Backend stage are updated by hand, with docker/service.Dockerfile.
        TRIVY_IMAGE = 'aquasec/trivy:0.70.0@sha256:be1190afcb28352bfddc4ddeb71470835d16462af68d310f9f4bca710961a41e'
        // The group that owns the Docker socket here: the build agents join it to use the socket too.
        DOCKER_GID = sh(returnStdout: true, script: 'stat -c %g /var/run/docker.sock').trim()
    }

    stages {
        stage('Preflight') {
            steps {
                checkout scm
                script {
                    // The node image web/Dockerfile builds with (Dependabot keeps it current), so stage 3 tests with
                    // the same Node that the web image is built with.
                    env.NODE_IMAGE = sh(returnStdout: true,
                        script: "sed -n 's/^FROM \\(node:[^ ]*\\) .*/\\1/p' web/Dockerfile | head -n 1").trim()
                    if (!env.NODE_IMAGE) { error 'could not read the node image from web/Dockerfile' }
                }
                sh '''#!/usr/bin/env bash
                    set -euo pipefail
                    echo "node image: $NODE_IMAGE"
                    for tool in docker kind kubectl; do
                        command -v "$tool" > /dev/null || { echo "Preflight refused: $tool is not installed in this Jenkins image"; exit 1; }
                    done
                    docker info > /dev/null || { echo "Preflight refused: the Docker daemon does not answer on the socket"; exit 1; }

                    # The platform's Compose stack (project "surge") and the build together do not fit in Docker's memory.
                    # This Jenkins is project "surge-jenkins": the filter matches a project name exactly, so it is not counted.
                    compose=$(docker ps --filter label=com.docker.compose.project=surge --format '{{.Names}}' | tr '\\n' ' ')
                    if [ -n "$compose" ]; then
                        echo "Preflight refused: the Compose stack (project surge) is running: $compose"
                        echo "Stop it first: docker compose -f compose.yaml -f compose.dev.yaml --profile core --profile platform down"
                        exit 1
                    fi

                    # One kind cluster at a time (D7). The developer's cluster "surge" must be removed first.
                    others=$(kind get clusters 2> /dev/null | grep -vx "$SURGE_KIND_CLUSTER" | grep -v '^No kind clusters' | tr '\\n' ' ' || true)
                    if [ -n "$others" ]; then
                        echo "Preflight refused: another kind cluster exists: $others"
                        echo "Remove it first: kind delete cluster --name <name> (scripts/k8s/down.sh removes surge)"
                        exit 1
                    fi

                    # A cluster of ours left behind by a build that was killed would still hold memory during the tests.
                    if kind get clusters 2> /dev/null | grep -qx "$SURGE_KIND_CLUSTER"; then
                        echo "removing a leftover $SURGE_KIND_CLUSTER cluster"
                        bash scripts/k8s/down.sh
                    fi
                '''
            }
        }

        stage('Backend') {
            agent {
                docker {
                    // The image docker/service.Dockerfile builds with: Maven 3.9.16 on Temurin 25.
                    image 'maven:3.9.16-eclipse-temurin-25-noble@sha256:93b8a14ea2f412782e4e842651273b4d903e35cc496284f178fbbe2d67d00976'
                    reuseNode true
                    // Testcontainers starts its containers through the host's Docker (the socket, in the socket's group)
                    // and reaches their published ports on the host (host.docker.internal). The Maven repository is the
                    // volume of the Jenkins container, so a build after the first downloads nothing.
                    args "-v /var/run/docker.sock:/var/run/docker.sock --group-add ${env.DOCKER_GID} " +
                         "--add-host=host.docker.internal:host-gateway -e TESTCONTAINERS_HOST_OVERRIDE=host.docker.internal " +
                         "-e HOME=/tmp -v surge-jenkins-maven-cache:/var/maven-cache"
                }
            }
            steps {
                sh 'mvn -B -Dmaven.repo.local=/var/maven-cache/repository verify'
            }
            post {
                always {
                    // Surefire (unit tests) and Failsafe (integration tests) write the same report format.
                    junit testResults: '**/target/surefire-reports/TEST-*.xml, **/target/failsafe-reports/TEST-*.xml', allowEmptyResults: false
                }
            }
        }

        stage('Web') {
            agent {
                docker {
                    image "${env.NODE_IMAGE}"
                    reuseNode true
                    args '-e HOME=/tmp -e npm_config_cache=/tmp/.npm'
                }
            }
            steps {
                dir('web') {
                    sh 'npm ci --no-audit --no-fund'
                    // ci.yml runs `npx vitest run` (web has no "test" script).
                    sh 'npx vitest run'
                    sh 'npm run build'
                }
                // The Grafana dashboards: valid JSON, only provisioned data source uids, only known metric names.
                sh 'node --test scripts/check-dashboards.test.mjs'
                sh 'node scripts/check-dashboards.mjs'
            }
        }

        stage('Images') {
            steps {
                script {
                    for (img in images) {
                        // Same build as ci.yml: BuildKit, the module and port as build arguments for the Spring services.
                        def args = img.module ? "--build-arg MODULE=${img.module} --build-arg PORT=${img.port}" : ''
                        sh "DOCKER_BUILDKIT=1 docker build -f ${img.dockerfile} ${args} -t surge/${img.name}:${SURGE_IMAGE_TAG} ${img.context}"
                    }
                }
            }
        }

        stage('Image scan') {
            steps {
                script {
                    // Like ci.yml (fail-fast: false): scan every image, then fail if any had a finding. The database is
                    // cached in a volume. No ignore file: a fixable HIGH or CRITICAL fails the build.
                    def failed = []
                    for (img in images) {
                        def status = sh(returnStatus: true, script:
                            'docker run --rm -v /var/run/docker.sock:/var/run/docker.sock ' +
                            '-v surge-jenkins-trivy-cache:/root/.cache/trivy ' +
                            "\"\$TRIVY_IMAGE\" image --no-progress --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 surge/${img.name}:${SURGE_IMAGE_TAG}")
                        if (status != 0) { failed << img.name }
                    }
                    if (failed) { error "Trivy found fixable HIGH or CRITICAL vulnerabilities in: ${failed.join(', ')}" }
                }
            }
        }

        stage('Kubernetes manifests') {
            steps {
                sh 'bash scripts/k8s/validate.sh'
            }
        }

        stage('Deploy to kind') {
            options { timeout(time: 30, unit: 'MINUTES') }
            // Mounted read-only into the Jenkins container (compose.jenkins.yaml), never copied into the workspace. Set
            // here and not for the whole pipeline: the docker agents of stages 2 and 3 receive every pipeline variable,
            // and the Spring services read a variable of the SAME NAME (a directory of files named after variables), so
            // the backend tests would read docker/secrets as if it were one.
            environment {
                SURGE_SECRETS_DIR = '/surge-secrets'
                SURGE_ENV_FILE = '/surge-env/.env'
            }
            steps {
                // up.sh creates the cluster surge-ci and its Secrets from /surge-secrets, deploy.sh loads the images
                // surge/*:jenkins-N into it and waits until everything is available.
                sh 'bash scripts/k8s/up.sh'
                sh 'bash scripts/k8s/deploy.sh'
            }
        }

        stage('Smoke on kind') {
            options { timeout(time: 15, unit: 'MINUTES') }
            steps {
                sh 'bash scripts/k8s/smoke.sh'
            }
        }
    }

    post {
        always {
            // Whatever happened: the throwaway cluster goes, then this build's images (the base images and the build
            // cache stay, so the next build is fast). `|| true`: a cleanup that fails must not hide the build's result.
            sh '''#!/usr/bin/env bash
                if [ -f scripts/k8s/down.sh ]; then bash scripts/k8s/down.sh || true; fi
                ids=$(docker images --filter "reference=surge/*:${SURGE_IMAGE_TAG}" -q | sort -u)
                if [ -n "$ids" ]; then docker rmi -f $ids || true; fi
                echo "kind clusters left: $(kind get clusters 2>&1 | tr '\\n' ' ')"
            '''
            cleanWs(deleteDirs: true, notFailBuild: true)
        }
    }
}
