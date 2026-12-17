import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import handler from './api/github.ts';
import { buildKind, buildVersion, versionPath } from './src/app-version.ts';

const github: Plugin = {
  name: 'agentopia-github',
  configureServer(server) {
    server.middlewares.use('/api/github', handler);
  },
  configurePreviewServer(server) {
    server.middlewares.use('/api/github', handler);
  },
};

// Vercel은 빌드에 배포 환경과 커밋을 전달합니다. 그 밖의 빌드와 개발 서버는
// development이며, 식별자의 빌드 시각으로 서로 구분합니다.
const metadata = buildVersion({
  kind: buildKind(process.env.VERCEL_ENV),
  commit: process.env.VERCEL_GIT_COMMIT_SHA,
  builtAt: new Date(),
});
const metadataBody = `${JSON.stringify(metadata)}\n`;

// 번들에 넣은 식별자와 같은 값을 배포 결과물의 메타데이터로 내보냅니다.
// 미리보기 서버는 빌드가 만든 파일을 그대로 제공합니다.
const version: Plugin = {
  name: 'agentopia-version',
  config() {
    return {
      define: { __APP_VERSION__: JSON.stringify(metadata.version) },
    };
  },
  configureServer(server) {
    server.middlewares.use(versionPath, (_request, response) => {
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      response.setHeader('Cache-Control', 'no-store');
      response.end(metadataBody);
    });
  },
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: versionPath.slice(1),
      source: metadataBody,
    });
  },
};

export default defineConfig({
  plugins: [react(), github, version],
  server: { host: '0.0.0.0' },
});
