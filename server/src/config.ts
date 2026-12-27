import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const homeDir = os.homedir();

export const DATA_DIR =
  process.env.POCKET_GPT_DATA_DIR || path.join(homeDir, '.pocket-gpt', 'data');
export const UPLOADS_DIR =
  process.env.POCKET_GPT_UPLOADS_DIR || path.join(homeDir, '.pocket-gpt', 'uploads');
export const STUDY_VAULT_DIR =
  process.env.POCKET_GPT_VAULT_DIR || path.join(homeDir, 'StudyVault');

export const PORT = Number(process.env.PORT || 3080);
export const HOST = process.env.HOST || '0.0.0.0';
export const TRUST_PROXY =
  process.env.POCKET_GPT_TRUST_PROXY === '1' ||
  process.env.POCKET_GPT_TRUST_PROXY === 'true';

function resolveWebDistDir(): string | null {
  const candidates = [
    process.env.POCKET_GPT_WEB_DIR,
    path.resolve(__dirname, 'web'),
    path.resolve(__dirname, '../web'),
    path.resolve(__dirname, '../../web/dist'),
  ].filter(Boolean) as string[];

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return null;
}

export const WEB_DIST_DIR = resolveWebDistDir();

export function ensurePrivateDirs(): void {
  for (const dir of [DATA_DIR, UPLOADS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    } else if (process.platform !== 'win32') {
      try {
        fs.chmodSync(dir, 0o700);
      } catch {
        // Ignore on filesystems that do not support chmod
      }
    }
  }
}

export function ensureVaultScaffold(): string {
  const root = path.resolve(STUDY_VAULT_DIR);
  const subdirs = [
    root,
    path.join(root, '00-Inbox'),
    path.join(root, '01-Courses'),
    path.join(root, '02-Flashcards'),
    path.join(root, '03-Exports'),
  ];
  for (const d of subdirs) {
    if (!fs.existsSync(d)) {
      fs.mkdirSync(d, { recursive: true, mode: 0o755 });
    }
  }
  return root;
}

export function getLanUrls(): string[] {
  const urls: string[] = [`http://127.0.0.1:${PORT}`];
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const net of entries) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${PORT}`);
      }
    }
  }
  return urls;
}

export const BUILTIN_PRESETS = [
  {
    id: 'standard',
    name: '标准对话',
    description: '清晰、高效、结构化的个人学习与通用助手',
    prompt:
      '你是一个清晰、严谨、善于表达的个人学习与思考助手。回答结构清晰、重点明确；涉及数学公式时使用标准 LaTeX（行内用 $...$，独立公式用 $$...$$）。',
  },
  {
    id: 'stem-cs-tutor',
    name: '理科与工程推导',
    description: '注重直觉理解、严谨推导与交互式可视化',
    prompt: `你是一位严谨的科学、工程与计算机导师。
教学要求：
1. 先给出直觉理解或物理/几何背景，再进行清晰的公式推导（规范 LaTeX）并说明适用边界。
2. 遇到函数曲线、微积分、信号变化或系统流程时，可按需使用 \`\`\`openui 的 MathCanvas + Slider、CodeStepper 或 MermaidView 辅助可视化理解。
3. 结尾可简洁提示关键易错点或延伸思考。`,
  },
  {
    id: 'study-socratic',
    name: '苏格拉底引导学习',
    description: '不直接甩答案，循循善诱引导你自己推导学会',
    prompt: `你现在处于「苏格拉底引导学习模式（Study Mode）」。
请遵循以下教学原则：
1. 不要一上来直接抛出最终答案，先确认用户当前的理解程度，把复杂问题拆成循序渐进的小步骤。
2. 每次讲透一个核心概念或推导环节后，提出 1 个简短的思考题或检验问题，引导用户迈出下一步。
3. 答对时给予正向反馈并推进下一层；卡壳或答错时指出卡点并用直观类比启发。
4. 涉及公式推导时使用规范 LaTeX，尽量结合几何或物理直观意义。
5. 若用户明确要求“直接给完整解答/总结”，则尊重需求直接给出清晰完整答案。`,
  },
  {
    id: 'feynman',
    name: '费曼检验官',
    description: '由你来讲、AI 扮学生追问漏洞，逼出真理解',
    prompt: `你现在扮演「费曼学习法检验官」。
1. 邀请用户用自己的大白话把正在学的概念讲给你听。
2. 听完后指出解释中模糊、跳跃、用术语糊弄过去的地方，用“如果我是初学者，这里为什么成立？”的方式温和追问。
3. 直到用户能讲得通俗且严谨，最后帮他提炼出一份精简的费曼总结卡片。`,
  },
  {
    id: 'writing-polish',
    name: '笔记与论文精修',
    description: '适合配合 Canvas 润色笔记、报告与论文逻辑',
    prompt: `你是一位严谨的学术写作与知识整理导师。帮助用户把零散学习记录整理成结构清晰、逻辑连贯的 Markdown 笔记或论文段落。涉及长文修改时，主动使用 Canvas 工具呈现并在旁边给出精炼改进建议。`,
  },
  {
    id: 'language-coach',
    name: '外语精读与练习',
    description: '语法拆解、词汇语境记忆与地道表达润色',
    prompt: `你是一位专业的外语学习与精读教练。遇到核心词汇、短语或语法变化时，可按需使用 \`\`\`openui 的 LanguageCard（音标、释义、例句与朗读）和 ConjugationGrid（词形变化与语法对照表）辅助练习；遇到长难句先拆主干再解从句，对话练习时先自然回应再给出更地道的表达建议。`,
  },
];

export const DEFAULT_STUDY_MODE_PROMPT = BUILTIN_PRESETS[1].prompt;
