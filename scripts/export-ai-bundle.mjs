import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const studioRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const outDir = resolve(process.argv[2] || join(studioRoot, 'exports/ai-bundle'));

const DOC_ORDER = [
  'README.md',
  'docs/ARCHITECTURE.md',
  'docs/ROADMAP.md',
  'docs/PROGRESS.md',
  'docs/TASKS.md',
  'docs/WORKFLOW_COOKBOOK.md',
  'docs/CLI_AND_MANIFEST.md',
  'docs/TESTING.md',
  'docs/SPECIALIST_TOOLS.md',
  'docs/OPERATIONS.md',
];

const EXCLUDED_DIRS = new Set([
  '.git',
  '.runtime',
  'node_modules',
  'outputs',
  'exports',
  'portal',
  'dist',
  '.github',
]);

const ALLOWED_SOURCE_DIRS = ['schemas', 'src', 'scripts', 'templates', 'tests', 'fixtures'];
const ALLOWED_EXTS = new Set(['.mjs', '.js', '.cjs', '.py', '.html', '.css', '.json', '.yml', '.yaml', '.ps1', '.sh', '.txt', '.md']);
const MAX_SINGLE_FILE_BYTES = 512 * 1024;

function isSecretLikeFile(name) {
  return /^\.env(\.|$)/i.test(name) || /\.(pem|key|p12|pfx|jks|db|db-shm|db-wal|sqlite|sqlite3)$/i.test(name);
}

function langForFile(relPath) {
  const lower = relPath.toLowerCase();
  if (lower.endsWith('dockerfile')) return 'dockerfile';
  const map = {
    '.mjs': 'javascript',
    '.js': 'javascript',
    '.cjs': 'javascript',
    '.py': 'python',
    '.html': 'html',
    '.css': 'css',
    '.json': 'json',
    '.yml': 'yaml',
    '.yaml': 'yaml',
    '.ps1': 'powershell',
    '.sh': 'bash',
    '.md': 'markdown',
    '.txt': 'text',
  };
  return map[extname(lower)] || 'text';
}

async function buildTree(dir, prefix = '', depth = 0, maxDepth = 4) {
  if (depth > maxDepth) return [];
  const entries = (await readdir(dir, { withFileTypes: true }))
    .filter(e => !EXCLUDED_DIRS.has(e.name) && !isSecretLikeFile(e.name))
    .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
  const lines = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const isLast = i === entries.length - 1;
    const branch = isLast ? '└── ' : '├── ';
    lines.push(`${prefix}${branch}${entry.name}${entry.isDirectory() ? '/' : ''}`);
    if (entry.isDirectory()) {
      const nextPrefix = `${prefix}${isLast ? '    ' : '│   '}`;
      lines.push(...await buildTree(join(dir, entry.name), nextPrefix, depth + 1, maxDepth));
    }
  }
  return lines;
}

async function collectSourceFiles(relDir) {
  const absDir = join(studioRoot, relDir);
  const entries = await readdir(absDir, { recursive: true, withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (isSecretLikeFile(entry.name)) continue;
    const full = join(entry.parentPath, entry.name);
    const rel = relative(studioRoot, full).replaceAll('\\', '/');
    const lower = entry.name.toLowerCase();
    const isDockerfile = lower === 'dockerfile' || lower.endsWith('.dockerfile');
    if (!isDockerfile && !ALLOWED_EXTS.has(extname(lower))) continue;
    // Bỏ qua file LICENSE font quá dài hoặc file fixture SVG/PNG/MP4 nhị phân
    if (rel.startsWith('fixtures/') && extname(lower) !== '.json') continue;
    const info = await stat(full);
    if (info.size > MAX_SINGLE_FILE_BYTES) continue;
    results.push({ rel, full, size: info.size });
  }
  return results.sort((a, b) => a.rel.localeCompare(b.rel));
}

function wrapFence(content, lang) {
  const longest = (content.match(/`{3,}/g) || []).reduce((m, s) => Math.max(m, s.length), 0);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${content.replace(/\r\n/g, '\n').trimEnd()}\n${fence}`;
}

async function main() {
  await mkdir(outDir, { recursive: true });
  const generatedAt = new Date().toISOString();
  const treeLines = ['video-studio/', ...await buildTree(studioRoot)];
  const treeBlock = `\`\`\`text\n${treeLines.join('\n')}\n\`\`\``;

  // 1. Gói tài liệu tiếng Việt (Handbook)
  const handbookParts = [
    '# AI Creative Studio (`video-studio`) — Sổ tay Tài liệu Tổng hợp cho Web AI',
    '',
    `- **Ngày xuất gói**: \`${generatedAt}\``,
    '- **Phạm vi**: `README.md` + 9 tài liệu tiếng Việt trong `docs/` (đã loại bỏ `.runtime/`, `outputs/`, nhị phân và 6 kho upstream).',
    '- **Lưu ý trạng thái trung thực**: Checklist gốc `21/23` công việc `Đã xong`, `2/23` công việc đang tạm hoãn chờ xác minh trực tiếp (`P0B-01`, `P3-02`); lộ trình mở rộng `1/1` (`SHOP-01`) `Đã xong`.',
    '',
    '## Cấu trúc thư mục mã nguồn (đã lọc file nặng)',
    '',
    treeBlock,
    '',
    '## Mục lục tài liệu trong gói',
    '',
    ...DOC_ORDER.map((doc, idx) => `${idx + 1}. \`${doc}\``),
    '',
  ];

  for (const rel of DOC_ORDER) {
    const raw = (await readFile(join(studioRoot, rel), 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
    handbookParts.push(`---\n\n<!-- FILE: ${rel} -->\n## Tệp: \`${rel}\`\n\n${raw}\n`);
  }

  const handbookPath = join(outDir, '01-project-handbook-vi.md');
  const handbookContent = `${handbookParts.join('\n')}\n`;
  await writeFile(handbookPath, handbookContent, 'utf8');

  // 2. Gói mã nguồn & schema
  const sourceFiles = [];
  for (const dir of ALLOWED_SOURCE_DIRS) {
    sourceFiles.push(...await collectSourceFiles(dir));
  }

  const sourceParts = [
    '# AI Creative Studio (`video-studio`) — Mã nguồn & JSON Schema Tổng hợp',
    '',
    `- **Ngày xuất gói**: \`${generatedAt}\``,
    `- **Tổng số tệp mã/cấu hình**: \`${sourceFiles.length}\` (chỉ gồm tệp văn bản trong \`schemas/\`, \`src/\`, \`scripts/\`, \`templates/\`, \`tests/\` và \`fixtures/**/*.json\`; không chứa khóa bí mật, \`.runtime/\`, \`outputs/\` hay mã nguồn 6 kho upstream).`,
    '',
    '## Cây thư mục',
    '',
    treeBlock,
    '',
    '## Danh sách tệp trong gói',
    '',
    ...sourceFiles.map((f, idx) => `${idx + 1}. \`${f.rel}\` (${(f.size / 1024).toFixed(1)} KB)`),
    '',
  ];

  for (const file of sourceFiles) {
    const raw = (await readFile(file.full, 'utf8')).replace(/^\uFEFF/, '');
    sourceParts.push(`---\n\n<!-- FILE: ${file.rel} -->\n## Tệp: \`${file.rel}\`\n\n${wrapFence(raw, langForFile(file.rel))}\n`);
  }

  const sourcePath = join(outDir, '02-project-source-and-schema.md');
  const sourceContent = `${sourceParts.join('\n')}\n`;
  await writeFile(sourcePath, sourceContent, 'utf8');

  // 3. Hướng dẫn dùng với NotebookLM / Web AI
  const guideContent = `# Hướng dẫn nạp dự án vào Google NotebookLM / Web AI

Thư mục này chứa 2 tệp Markdown gọn nhẹ đã lọc sạch \`.runtime/\`, \`outputs/\`, tệp nhị phân và 6 kho upstream:

1. **\`01-project-handbook-vi.md\`** — Toàn bộ tài liệu kiến trúc, lộ trình, tiến độ, sổ tay 6 workflow, CLI/Manifest, kiểm thử và vận hành.
2. **\`02-project-source-and-schema.md\`** — Toàn bộ mã nguồn \`src/\`, \`scripts/\`, \`templates/\`, \`tests/\`, \`schemas/project-v1.schema.json\` và \`fixtures/**/*.json\`.

## Cách sử dụng nhanh (3 bước)

1. Mở **Google NotebookLM** (https://notebooklm.google.com) — hoặc Gemini / Claude / ChatGPT trên web.
2. Tạo notebook mới (ví dụ \`AI Creative Studio — video-studio\`) và tải lên cả 2 tệp \`01-project-handbook-vi.md\` và \`02-project-source-and-schema.md\`.
3. Bạn có thể bấm **Audio Overview** (trong NotebookLM) để nghe tóm tắt dự án dạng podcast, hoặc hỏi trực tiếp bằng các câu mẫu sau:

- *"Tóm tắt kiến trúc tổng thể của video-studio và ranh giới giữa 4 repo tích hợp trực tiếp với 2 adapter opt-in (FlowKit, MCP for Blender)."*
- *"Giải thích luồng shop may mặc SHOP-01 (cli.mjs shop) hoạt động thế nào và cách đảm bảo nền, framing và clip nguồn không bị thay đổi giữa 2 biến thể chữ."*
- *"Tôi muốn chạy 1 chiến dịch quảng cáo áo polo gồm 3 biến thể hook/CTA và 1 bản 4K dọc, hãy chỉ ra đúng chuỗi lệnh CLI cần dùng."*
- *"Hai hạng mục P0B-01 và P3-02 hiện còn thiếu bước nào để hoàn tất xác minh trực tiếp?"*
- *"Kiểm tra xem có rủi ro bảo mật hoặc giới hạn giấy phép GPL nào trong src/flowkit-adapter.mjs và src/blender-mcp-adapter.mjs không?"*

## Lệnh cập nhật lại gói sau khi sửa code

\`\`\`powershell
& '.runtime/tools/node/node-v26.11.1-win-x64/node.exe' scripts/export-ai-bundle.mjs
\`\`\`
`;
  const guidePath = join(outDir, 'README-NOTEBOOKLM.md');
  await writeFile(guidePath, guideContent, 'utf8');

  console.log(JSON.stringify({
    outDir,
    handbook: { file: '01-project-handbook-vi.md', bytes: Buffer.byteLength(handbookContent, 'utf8'), docsCount: DOC_ORDER.length },
    source: { file: '02-project-source-and-schema.md', bytes: Buffer.byteLength(sourceContent, 'utf8'), filesCount: sourceFiles.length },
    guide: { file: 'README-NOTEBOOKLM.md', bytes: Buffer.byteLength(guideContent, 'utf8') },
  }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
