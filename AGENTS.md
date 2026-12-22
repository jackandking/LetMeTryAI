# LetMeTryAI - Agent Documentation

## Project Overview

LetMeTryAI is a modern, responsive web application platform featuring interactive mini-apps, games, and utilities. The project follows a centralized configuration architecture with comprehensive testing infrastructure.

**Live Site**: https://letmetryai.cn  
**API Base URL**: https://letmetry.cn

## Technology Stack

### Core Technologies
- **Frontend**: HTML5, CSS3, JavaScript (ES6+ modules)
- **Build Tools**: Node.js, npm
- **Testing**: Jest (unit/integration tests), Playwright (E2E tests)
- **Code Quality**: ESLint, Prettier
- **Server**: Python 3 (for local development server)

### MCP Server Integration
- **TypeScript-based MCP Server** for GitHub Copilot MySQL operations
- **Location**: `mcp-servers/letmetry-mysql/`
- **Purpose**: Database operations without API keys
- **Setup**: Run `./scripts/setup-mcp.sh`

## Project Structure

```
LetMeTryAI/
├── index.html              # Main application entry point
├── main.js                 # Main app logic (ES module)
├── styles.css              # Global styles
├── config.js               # Global configuration (for HTML script tags)
├── util.js                 # Legacy utility functions
├── firework.js             # Firework animation system
│
├── util/                   # Utility modules (ES6)
│   ├── config.js           # Centralized configuration exports
│   ├── ai_utils.js         # AI chat integration
│   ├── file-util.js        # File upload/download utilities
│   ├── mysql-util.js       # MySQL database operations
│   ├── github-util.js      # GitHub API utilities
│   └── weather-util.js     # Weather API utilities
│
├── apps-metadata.json      # App catalog configuration
│
├── mcp-servers/            # MCP Server for GitHub Copilot
│   └── letmetry-mysql/     # MySQL MCP Server
│       ├── src/            # TypeScript source
│       ├── dist/           # Compiled JavaScript
│       └── package.json    # Server dependencies
│
├── scripts/                # Website-dev tooling only
│   ├── setup-mcp.sh        # MCP Server setup
│   └── build-and-commit-mcp.sh  # MCP build script
│
├── .automation/            # All automation tooling (tracked)
│   ├── scripts/            # Automation scripts (cron jobs, CLI)
│   │   ├── daily-orchestrator.js
│   │   ├── daily_run.sh
│   │   ├── run-daily-profile.sh
│   │   ├── setup-cron.sh
│   │   ├── runtime-paths.js
│   │   ├── send_email.py
│   │   ├── publish-kuaishou-task.js
│   │   ├── fetch-*.js
│   │   ├── templates/          # Brand theme templates
│   │   └── topics/             # Topic queue management
│   ├── skills/             # Agent skills (16 skills)
│   │   ├── brand-profiles/
│   │   ├── topic-selector/
│   │   ├── kuaishou-publisher/
│   │   ├── voting-app-scaffold/
│   │   └── ...
│   ├── docs/               # Automation documentation
│   ├── config/             # Automation config files
│   └── .local/             # Runtime data (gitignored)
│       ├── auth/           # Session/auth files
│       ├── state/          # Email drafts, topics, processed IDs
│       ├── exports/        # Metrics, task exports
│       ├── logs/           # All automation logs
│       ├── screenshots/    # Automation screenshots
│       └── tmp/            # Temporary files
│
├── .github/                # GitHub configuration
│   ├── copilot-instructions.md  # Copilot coding guidelines
│   ├── copilot-mcp.json    # MCP server configuration
│   └── ISSUE_TEMPLATE/     # Issue templates
│
├── Component directories/  # Individual mini-apps (100+)
│   ├── firework/           # Fireworks animation app
│   ├── nanrenbao/          # Entertainment app
│   └── ...
│
├── tests/                  # Playwright E2E tests
├── images/                 # Static image assets
├── icons/                  # Favicon and icons
├── docs/                   # Website documentation
└── admin/                  # Admin tools
```

## Build and Development Commands

### Installation
```bash
npm install
```

### Development Server
```bash
# Option 1: npm script
npm run serve

# Option 2: helper script
./start_server.sh

# Server runs on http://localhost:8080
```

### MCP Server Setup (Optional)
```bash
./scripts/setup-mcp.sh
```

## Testing Commands

### Run All Tests
```bash
npm test
```

### Specific Test Categories
```bash
npm run test:unit        # Unit tests only (util/)
npm run test:integration # Integration tests
npm run test:regression  # Regression tests
npm run test:config      # Configuration tests
```

### Test Coverage
```bash
npm run test:coverage
```

### Watch Mode
```bash
npm run test:watch
```

### Simple Test Runner (No Dependencies)
```bash
node run-tests.js
```

### Playwright E2E Tests
```bash
npx playwright test
```

## Code Quality Commands

### Linting
```bash
npm run lint           # Check for issues
npm run lint:fix       # Fix auto-fixable issues
```

### Formatting
```bash
npm run format         # Format all files with Prettier
```

### Quality Check (Lint + Test)
```bash
npm run quality
```

## Code Style Guidelines

### JavaScript/ES6
- **Indentation**: 4 spaces
- **Quotes**: Single quotes
- **Semicolons**: Required
- **Trailing commas**: Never
- **Max line width**: 100 characters
- **Module system**: ES6 modules (`import`/`export`)

### Naming Conventions
- **Variables/Functions**: camelCase
- **Constants**: UPPER_SNAKE_CASE
- **Classes**: PascalCase
- **Files**: kebab-case or descriptive names

### Documentation
- All public functions require JSDoc comments
- Use `@param`, `@returns` tags appropriately
- Include descriptions for complex logic

### ESLint Rules (Key)
- `eqeqeq: error` - Always use strict equality
- `no-var: error` - Use `const`/`let` only
- `prefer-const: error` - Use `const` when possible
- `camelcase: error` - Enforce camelCase
- `require-jsdoc: warn` - JSDoc required for functions

### Prettier Configuration
- See `.prettierrc.js` for details
- JSON/Markdown: 2-space indentation
- HTML/CSS: 2-space indentation
- JavaScript: 4-space indentation

## Testing Instructions

### Test File Organization
- **Unit Tests**: `[module-name].test.js` in same directory
- **Integration Tests**: `integration.test.js` (root)
- **Regression Tests**: `regression.test.js` (root)
- **Config Tests**: `config.test.js` (root)

### Test Patterns
```javascript
// Import pattern
import { myFunction } from './my-module.js';
import { API_ENDPOINTS, BASE_URL } from './config.js';

// Test structure
describe('Feature Name', () => {
  it('should do something specific', () => {
    const result = myFunction('input');
    expect(result).toBe('expected-output');
  });

  it('should use centralized configuration', () => {
    expect(myFunction()).toContain(BASE_URL);
    expect(myFunction()).not.toContain('letmetryai.cn');
  });
});
```

### Required Test Coverage
- New functions: >= 90% coverage
- Configuration changes: 100% validation
- Edge cases and error handling must be tested
- All existing tests must continue to pass

### Mock Infrastructure
The `test-setup.js` provides global mocks for:
- `fetch()` - HTTP requests
- `File` - File objects
- `FormData` - Form data
- `Blob` - Binary data
- `console` - Logging functions

## Configuration System

### Dual Configuration Pattern
The project uses two configuration files for different contexts:

1. **`util/config.js`** - ES6 module exports (for modern JS)
   ```javascript
   import { BASE_URL, API_ENDPOINTS, getImageUrl } from './util/config.js';
   ```

2. **`config.js`** (root) - Global window properties (for HTML)
   ```html
   <script src="config.js"></script>
   <script>console.log(window.BASE_URL);</script>
   ```

### API Endpoints
All API calls must use centralized endpoints:
```javascript
API_ENDPOINTS = {
  AI_CHAT: `${BASE_URL}/ai/chat`,
  FILE_UPLOAD: `${BASE_URL}/file/upload`,
  FILE_DELETE: `${BASE_URL}/file/delete`,
  FILE_INFO: `${BASE_URL}/file/info`,
  FILE_LIST: `${BASE_URL}/file/list`,
  FILE_DOWNLOAD: `${BASE_URL}/file/download`,
  IMAGE_UPLOAD: `${BASE_URL}/image/upload`,
  MYSQL_QUERY: `${BASE_URL}/mysql/query`,
  MYSQL_GET_BY_ID: `${BASE_URL}/mysql/getById`,
  MYSQL_INSERT: `${BASE_URL}/mysql/insert`,
  MYSQL_UPDATE: `${BASE_URL}/mysql/update`,
  MYSQL_DELETE: `${BASE_URL}/mysql/delete`
}
```

### MySQL API Usage
**CRITICAL**: Always use `sql` parameter (NOT `query`):
```javascript
// CORRECT
await fetch(API_ENDPOINTS.MYSQL_QUERY, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ 
    sql: 'SELECT * FROM table WHERE id = ?',
    params: [id]
  })
});
```

### MySQL Mock Mode
Enable mock responses when database is unavailable:
```javascript
// In config.js or via URL parameter ?mock=true
window.ENABLE_MYSQL_MOCK = true;
```

## Security Considerations

### API Security
- Never hardcode API keys in source files
- Use parameterized queries for SQL operations
- Validate all user inputs
- Sanitize file paths (check for `..` sequences)

### Environment Variables
- Use `.env` file for sensitive configuration (not committed)
- MCP Server API keys are configured in `.github/copilot-mcp.json`

### File Upload Security
```javascript
// Always validate targetPath
if (typeof targetPath !== 'string' || targetPath.includes('..')) {
  throw new Error('Invalid targetPath');
}
```

## Agent Modification Rules

### `.automation/` Directory — Read-Only by Default
The `.automation/` directory contains critical automation tooling, cron jobs, and publisher scripts. **By default, treat this directory as read-only.**

If any task requires modifying code inside `.automation/` (including but not limited to `.automation/scripts/`, `.automation/skills/`, `.automation/config/`), you **must** explicitly ask the user for approval before making changes. Do not assume permission based on prior conversation context.

**Exception**: Reading logs, reports, and state files inside `.automation/.local/` for debugging or verification is always allowed.

## Development Conventions

### Adding New Mini-Apps
1. Create directory with lowercase-kebab-name
2. Include `index.html`, `app.js`, `styles.css`
3. Add entry to `apps-metadata.json`
4. Include tests if complex logic
5. Update this documentation

### Component Structure
Each mini-app should follow:
```
app-name/
├── index.html      # Semantic markup
├── app.js          # Modular logic
├── styles.css      # Component styles
└── images/         # Local assets
```

### Git Workflow
1. Create feature branch
2. Make changes with tests
3. Run `npm run quality`
4. Commit with descriptive messages
5. Create PR
6. **After `git push` in dev (`/Users/weiping/LetMeTryAI`), immediately `git pull --ff-only` in prod (`/Users/weiping/prod/LetMeTryAI`) to catch merge conflicts or deployment issues early**
7. **NEVER modify tracked files in prod (`/Users/weiping/prod/LetMeTryAI`) directly (e.g., `cp`, `sed`, manual edits). All prod updates must go through `dev → commit → push → prod pull`. Any exception requires explicit user approval.**

### Skills Maintenance
All `.agents/skills/<skill-name>/SKILL.md` files are the canonical documentation for that skill. **Stale references silently break automation.**

- **Referenced paths must exist**: Every file path or script referenced in `SKILL.md` (backtick-quoted or parenthesized) must point to an existing file.
- **Referenced scripts must be executable**: If `SKILL.md` mentions running a script (e.g. `node scripts/foo.js`), the script file must exist and be runnable.
- **Keep references in sync**: When moving, renaming, or deleting a file that is referenced by any `SKILL.md`, update the corresponding skill documentation in the same commit.
- **Run `skill-health-check` after structural changes**: If you refactor scripts or reorganize directories, run `node .automation/scripts/skill-health-check.js` to verify no references were broken.

### Database Schema Changes
- Document in `[feature]/database-schema.sql`
- Update MCP server queries if needed
- Include migration scripts if necessary

## Deployment

### Production Checklist
- [ ] All tests pass (`npm run quality`)
- [ ] No hardcoded URLs (use `BASE_URL`)
- [ ] Error handling implemented
- [ ] Console logs cleaned up (or use proper logging)
- [ ] Assets optimized

### Browser Support
- Chrome 60+
- Firefox 60+
- Safari 12+
- Edge 79+

## MCP Server Usage

### Available Tools
- **MySQL Query**: Execute database queries
- **File System**: Access repository files
- **Sequential Thinking**: Complex problem solving
- **Playwright**: Browser automation
- **AgentMail**: Email capabilities

### Example MCP Queries
```
@workspace Show me the latest 10 images from beauty_images table
@workspace Query the app_visits table for visit counts
@workspace Get the schema for handsome_images table
```

## Troubleshooting

### Common Issues

**Module import errors**: Ensure correct import paths with `.js` extension

**Mock failures**: Check that `test-setup.js` is properly configured in Jest

**Configuration errors**: Verify `BASE_URL` consistency across all modules

**MCP Server not working**: Run `./scripts/setup-mcp.sh` to rebuild

### Debug Commands
```bash
# Validate configuration files
node -c config.js && node -c util/config.js

# Check all test files syntax
for file in *.test.js util/*.test.js; do node -c "$file"; done

# List all mini-apps
cat apps-metadata.json | grep '"id"'
```

## Resources

- **API Documentation**: https://letmetry.cn/api-docs
- **Testing Guide**: `./TESTING.md`
- **Copilot Instructions**: `./.github/copilot-instructions.md`
- **MCP Server README**: `./mcp-servers/letmetry-mysql/README.md`

## Landing Page Path Rules (2026-12-22, mandatory)

> 起因：G1 路线闸把线名前缀硬套在根目录裸 slug 上，产出 `womanai/wedding-day-memory`、
> `elder-love/elder-deposit-reminder` 两个 404 落地页，12-05~12-15 招致快手 7 封「严重异常问题」
> 整改通知，累计解绑 5 条视频挂载，12-22 女人宝被停广告分成投放（见 PIT-20261222-g1-route-guard-404）。

**唯一铁律：`target` 必须等于页面在站点上的真实相对路径；前缀由物理目录决定，与产品线无关；
发布前必过 HTTP 200 + 软 404 可达预检。**

三种页面布局（并存，不强行统一）：

| 类型 | 存放 | target 形态 | 例子 |
|---|---|---|---|
| A 每日一页遗留（2026-12-20 已停产，不再新增） | 仓库根目录 `<slug>/` | 裸 `<slug>` | `wedding-day-memory`（旧位置，保留兼容存量挂载） |
| B 产品线专属目录（现行主线） | `<line>/<slug>/` | 带线前缀 `<line>/<slug>` | `womanai/wedding-day-memory`、`elder-love/elder-deposit-reminder`、`parent-tools/parent-type-test`、`nanrenbao/beauty-scratch` |
| C 跨产品通用页 | `common/`、`tools/` | 带 `common/` 或 `tools/` 前缀 + `?v=` 分线 | `common/emotion-scene`、`tools/expression-check.html` |

新建页面归属规则：
- 某线专属页 → 放 B 类 `<line>/` 目录，带线前缀；
- 跨产品实验/创意页 → 放 C 类 `common/` 目录，带 `common/` 前缀，用 `?v=<线>-<渠道>` 分线；
- **不再往根目录新增 A 类裸 slug 页**。

资源引用注意：B 类二级目录页面的 `util.js` 相对路径是 `../../util.js`（根目录是 `../util.js`），
复制或搬迁页面时必须同步修正，否则 JS 加载失败。

发布防线（不可绕过）：
- `g1-flywheel.mjs`：路径格式闸 + 落地页 HTTP 200 硬预检（含软 404 标题识别）；
- `publish.mjs`：`MINI_APP_HOSTS` 登记 appid→域名 + `landingGuard` 可达预检；
- `gen-g1-pool.mjs`：不再用 `routeCheck` 前缀硬校验，避免扩池时复原错误前缀。
- 归属校验不用 `metadata.json` 的 `profileId`（可能是跨线通用页，如 `wedding-day-memory` 标 `elder-love` 却挂在 womanai 线），
  串线判据用模板 `miniAppId` + 快手 `resource/checkResource`。

## Contact

For issues or questions, refer to the GitHub Issues section or contact the LetMeTryAI Team.
