import { readFile, writeFile } from 'node:fs/promises';
import { digest } from './manifest.mjs';
import { pinnedPackage, runtimeRequire } from './runtime.mjs';

pinnedPackage('zod');
const { z } = runtimeRequire('zod');

const spoken = z.string().trim().min(1).max(96).refine(value => !/[\r\n]/.test(value), 'Mỗi câu đọc cần nằm trên một dòng.');
const description = z.string().trim().min(1).max(240);
const routing = {
  fashion: { sceneProvider: 'local', look: ['Khung sản phẩm đã duyệt', 'Cận chất liệu và chi tiết', 'Khung sản phẩm với lời kêu gọi'] },
  'home-goods': { sceneProvider: 'local', look: ['Tổng thể sản phẩm', 'Chi tiết công năng', 'Sản phẩm trong bối cảnh sử dụng'] },
  'animation-2d': { sceneProvider: 'lemo', look: ['Giới thiệu nhân vật', 'Hành động chính', 'Khung kết'] },
  'animation-3d': { sceneProvider: 'blender', look: ['Khung dựng bối cảnh', 'Chuyển động máy hoặc nhân vật', 'Khung kết'] },
  philosophy: { sceneProvider: 'lemo', look: ['Khung tĩnh mở ý', 'Chuyển động minh họa ý chính', 'Khung lắng để kết ý'] },
  storytelling: { sceneProvider: 'lemo', look: ['Giới thiệu bối cảnh', 'Diễn biến chính', 'Kết câu chuyện'] },
};
const workflow = z.enum(Object.keys(routing));
const briefSchema = z.strictObject({
  schemaVersion: z.literal(1),
  title: z.string().trim().min(1).max(72),
  workflow,
  audience: description,
  goal: description,
  maxSeconds: z.int().min(6).max(120),
  opening: spoken,
  message: spoken,
  closing: spoken,
});
const drafts = z.array(z.strictObject({ narration: spoken, visual: description, camera: description })).min(1).max(8);
const planSchema = z.strictObject({
  schemaVersion: z.literal(1), title: briefSchema.shape.title, workflow, audience: description, goal: description,
  maxSeconds: briefSchema.shape.maxSeconds, briefSha256: z.string().regex(/^[a-f0-9]{64}$/),
  director: z.enum(['rules', 'imported-draft']),
  shots: z.array(z.strictObject({
    shotId: z.string().regex(/^shot-[1-8]$/), sceneProvider: z.enum(['local', 'lemo', 'blender']),
    narration: spoken, visual: description, camera: description,
  })).min(1).max(8),
});

export async function planFromBrief(briefPath, draftPath) {
  const bytes = await readFile(briefPath);
  const brief = briefSchema.parse(JSON.parse(bytes.toString('utf8')));
  const route = routing[brief.workflow];
  const shotDrafts = draftPath ? drafts.parse(JSON.parse(await readFile(draftPath, 'utf8'))) :
    [brief.opening, brief.message, brief.closing].map((narration, index) => ({
      narration, visual: route.look[index], camera: 'Giữ máy cố định.',
    }));
  return planSchema.parse({
    schemaVersion: 1, title: brief.title, workflow: brief.workflow, audience: brief.audience,
    goal: brief.goal, maxSeconds: brief.maxSeconds, briefSha256: digest(bytes), director: draftPath ? 'imported-draft' : 'rules',
    shots: shotDrafts.map((draft, index) => ({ ...draft, shotId: `shot-${index + 1}`, sceneProvider: route.sceneProvider })),
  });
}

export async function directorRequest(briefPath) {
  const brief = briefSchema.parse(JSON.parse(await readFile(briefPath, 'utf8')));
  return {
    instruction: 'Viết storyboard tiếng Việt từ brief. Trả về đúng JSON theo schema. Giữ ý và dữ kiện trong brief, mỗi câu đọc tối đa 96 ký tự, tránh yêu cầu sinh tư liệu hay gọi công cụ.',
    brief,
    responseSchema: z.toJSONSchema(drafts),
  };
}

export async function readPlan(path) {
  const plan = planSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  for (const [index, shot] of plan.shots.entries()) {
    if (shot.shotId !== `shot-${index + 1}` || shot.sceneProvider !== routing[plan.workflow].sceneProvider) {
      throw new Error('Thứ tự cảnh hoặc nguồn cảnh của storyboard không hợp lệ.');
    }
  }
  return plan;
}

export async function writePlan(brief, output, draft) {
  await writeFile(output, `${JSON.stringify(await planFromBrief(brief, draft), null, 2)}\n`, { flag: 'wx' });
}
