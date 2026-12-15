FROM node:24-bookworm@sha256:2eff7bfe375e165896a9398f15ec98647a1882909c9fb31fca16dd3e1dfe3624

ENV PLAYWRIGHT_BROWSERS_PATH=/opt/agentopia/browsers
WORKDIR /opt/agentopia
COPY --chmod=0644 package.json package-lock.json ./
RUN npm ci --ignore-scripts \
    && ./node_modules/.bin/playwright install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/* /root/.npm
