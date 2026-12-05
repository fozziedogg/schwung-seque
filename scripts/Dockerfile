# seque build environment: aarch64 Linux, glibc 2.35 (same as Move's).
# On an Apple Silicon Mac this runs natively (no emulation, no cross-compiler).
FROM --platform=linux/arm64 ubuntu:22.04

RUN apt-get update && apt-get install -y --no-install-recommends \
        gcc libc6-dev binutils file \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /build
