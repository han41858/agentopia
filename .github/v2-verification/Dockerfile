FROM node:24-bookworm

ENV PLAYWRIGHT_BROWSERS_PATH=/opt/agentopia/browsers
WORKDIR /opt/agentopia
COPY --chmod=0644 package.json package-lock.json ./
RUN npm ci --ignore-scripts \
    && ./node_modules/.bin/playwright install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/* /root/.npm
