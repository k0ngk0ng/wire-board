FROM golang:1.26.2-bookworm@sha256:47ce5636e9936b2c5cbf708925578ef386b4f8872aec74a67bd13a627d242b19 AS golang
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS javascript
FROM mcr.microsoft.com/playwright:v1.56.1-noble@sha256:f1e7e01021efd65dd1a2c56064be399f3e4de00fd021ac561325f2bfbb2b837a
COPY --from=golang /usr/local/go /usr/local/go
COPY --from=javascript /usr/local/ /usr/local/
ENV PATH=/usr/local/go/bin:$PATH GOTOOLCHAIN=local GOTELEMETRY=off CGO_ENABLED=0 GOFLAGS=-mod=readonly
WORKDIR /kit
COPY web/package.json web/package-lock.json web/
RUN npm ci --prefix web --ignore-scripts --no-audit --no-fund && npm install --prefix /kit --ignore-scripts --no-audit --no-fund --no-save playwright-core@1.56.1 && npm cache clean --force
COPY go.mod go.sum LICENSE ./
RUN go mod download github.com/corentings/chess/v2 golang.org/x/text && chmod -R a+rX /root/go && mv /root/go /kit/gopath
ENV GOPROXY=off GOSUMDB=off GOPATH=/kit/gopath GOCACHE=/kit/cache
COPY internal/gameapi internal/gameapi
RUN GOOS=wasip1 GOARCH=wasm go build ./internal/gameapi encoding/json crypto/sha256 context fmt io os github.com/corentings/chess/v2 && GOOS=js GOARCH=wasm go build ./internal/gameapi encoding/json syscall/js && go build ./internal/gameapi testing fmt encoding/json crypto/sha256 context os && chmod -R a+rX /kit/cache
COPY web/src web/src
COPY sdk/game-version.ts sdk/game-version.ts
COPY web/tsconfig.json web/
COPY sdk/studio/build/ tool/
COPY artifacts/studio-fluency-host /kit/fluency-host
COPY artifacts/studio-fluency-web /kit/fluency-web
RUN (test -f tool/node-types.tgz || node -e "fetch('https://registry.npmjs.org/@types/node/-/node-24.10.1.tgz').then(r=>r.arrayBuffer()).then(data=>require('fs').writeFileSync('tool/node-types.tgz',Buffer.from(data)))") && echo '554c7b285be7d92f5c7ed325f51333ebee131c4b0dc2aba22d8ad71a01f4c3e6  tool/node-types.tgz' | sha256sum -c - && mkdir -p /kit/test/node_modules/@types && tar -xzf tool/node-types.tgz -C /kit/test/node_modules/@types && rm tool/node-types.tgz
RUN chmod -R a+rX /kit/tool /kit/internal /kit/sdk /kit/web/src && chmod a+r /kit/go.* /kit/web/*.json
ENV HOME=/tmp GOCACHE=/tmp/go-cache TMPDIR=/tmp
USER 10001:10001
ENTRYPOINT ["node","/kit/tool/build.mjs"]
