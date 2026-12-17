FROM public.ecr.aws/docker/library/golang:1.26.4-alpine3.22@sha256:727cfc3c40be55cd1bc9a4a059406b28a059857e3be752aa9d09531e12c20c56 AS builder

WORKDIR /app

ENV CGO_ENABLED 0

RUN go install go.k6.io/xk6/cmd/xk6@v0.11.0

# xk6's dependency resolver can pull a module (e.g. github.com/onsi/gomega) whose go.mod
# declares a `go` directive newer than the digest-pinned toolchain above; GOTOOLCHAIN=local
# (the image's default) then refuses to build instead of fetching the newer toolchain.
# GOTOOLCHAIN=auto lets the Go command download and use that newer toolchain for the
# build, without changing the pinned base image itself.
ENV GOTOOLCHAIN auto

RUN xk6 build \
    --with github.com/szkiba/xk6-faker@v0.3.0  \
    --with github.com/mstoykov/xk6-counter@v0.0.1  \
    --with github.com/grafana/xk6-exec@v0.3.0  \
    --with github.com/avitalique/xk6-file@v1.4.0
    
FROM public.ecr.aws/docker/library/alpine:3.21@sha256:48b0309ca019d89d40f670aa1bc06e426dc0931948452e8491e3d65087abc07d

COPY --from=builder /app/k6 /bin/

ENTRYPOINT [ "k6" ]