import { defineConfig, devices } from '@playwright/test';

const port = 4173;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // CI에서만 실패한 테스트를 한 번 다시 실행합니다. 재시도에서 통과하면
  // flaky로 기록되고 작업은 성공하며, 재시도에서도 실패하면 작업이 실패합니다.
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [
        ['list'],
        // CI 요약, 실패·flaky 주석(.github/scripts/ai-development/ui-report.mjs)과
        // 결과물에 사용합니다. github 리포터 주석은 이 주석으로 대체합니다.
        ['json', { outputFile: 'test-results/results.json' }],
      ]
    : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 1280, height: 900 },
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    trace: 'retain-on-failure',
  },
  // 배포와 같은 빌드 결과물을 띄워 검사합니다. GitHub 요청은 테스트가 모두
  // 고정 응답으로 바꾸므로 이 서버의 API 경로는 호출되지 않습니다.
  webServer: {
    command: `npm run build && npx vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
