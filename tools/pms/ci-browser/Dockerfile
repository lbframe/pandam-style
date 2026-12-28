# The CI browser and the system libraries it needs, for runners where the job
# cannot install packages. The build context is the directory fetch.sh filled:
# it holds the verified, unpacked chrome-linux64 archive.
FROM ubuntu:24.04@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391

COPY chrome-linux64 /opt/pms-ci-browser/chrome-linux64

# The archive lists its own package dependencies in deb.deps. The other
# packages are what the qualification scripts call beside Node, which the
# runner provides, and libatomic1: the official Node 26 binary links it.
RUN apt-get update -qq \
  && DEBIAN_FRONTEND=noninteractive xargs -d '\n' \
    apt-get satisfy -y -qq --no-install-recommends \
    < /opt/pms-ci-browser/chrome-linux64/deb.deps \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
    curl git libatomic1 perl procps unzip xz-utils \
  && rm -rf /var/lib/apt/lists/*
