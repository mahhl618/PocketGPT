import { library as intelligentUiLibrary } from '@openuidev/intelligent-ui-library';
import { defineAction, defineComponent, useIsStreaming } from '@openuidev/react-lang';
import { z } from 'zod/v4';
import { MarkdownContent } from '../MarkdownContent';
import { CodeStepper } from './CodeStepper';
import { BentoGrid, MediaGallery, Timeline } from './EditorialPrimitives';
import { InlineSandboxView } from './InlineSandboxView';
import { ConjugationGrid, LanguageCard } from './LanguageCard';
import { MathCanvas } from './MathCanvas';
import { MermaidView } from './MermaidBlock';
import { stemFunctions } from './stemFunctions';

const MarkdownOverride = defineComponent({
  name: 'Markdown',
  props: z.object({ text: z.string() }),
  description: 'Rich Markdown prose with headings, lists, tables, code highlighting, and KaTeX LaTeX formulas ($...$ and $$...$$).',
  component: ({ props }) => <MarkdownContent content={String(props.text || '')} compact />,
});

const HtmlViewOverride = defineComponent({
  name: 'HtmlView',
  props: z.object({
    html: z.string(),
    height: z.number().optional(),
    title: z.string().optional(),
  }),
  description:
    'Inline offline-safe sandboxed HTML/Canvas/WebGL/3D view with auto-height, Chart.js, KaTeX, and Three.js preloaded locally. Use ONLY for custom frame-loop physics/3D/canvas simulations that declarative components cannot express.',
  component: function PocketHtmlView({ props }) {
    const isStreaming = useIsStreaming();
    return (
      <InlineSandboxView
        html={typeof props.html === 'string' ? props.html : ''}
        height={typeof props.height === 'number' ? props.height : undefined}
        title={typeof props.title === 'string' ? props.title : undefined}
        pending={isStreaming}
      />
    );
  },
});

const CopyToClipboardAction = defineAction({
  name: 'CopyToClipboard',
  description: 'Copy text to the user clipboard',
  params: z.object({ text: z.string() }),
});

const SpeakAction = defineAction({
  name: 'Speak',
  description: 'Speak text aloud using native TTS (lang: en, fr, de, ru, es, ja, ko, zh; rate: 0.7 for slow, 1.0 normal)',
  params: z.object({
    text: z.string(),
    lang: z.string().optional(),
    rate: z.number().optional(),
  }),
});

const SaveToVaultAction = defineAction({
  name: 'SaveToVault',
  description: 'Save a markdown note directly into StudyVault/00-Inbox/',
  params: z.object({
    title: z.string(),
    content: z.string(),
  }),
});

/**
 * PocketGPT Ultimate Intelligent UI Library:
 * - Inherits all 52 battle-tested primitives & 59 @functions from @openuidev/intelligent-ui-library
 * - Upgrades Markdown (KaTeX math) and HtmlView (LittlePress-Aegis offline LAN sandbox + PNG snapshot)
 * - Adds STEM MathCanvas (Mafs), CS CodeStepper & MermaidView, Multi-Language LanguageCard & ConjugationGrid
 * - Adds 21 STEM/CS/Probability @functions and CopyToClipboard / Speak / SaveToVault actions
 */
export const pocketLibrary = intelligentUiLibrary.extend({
  components: {
    override: [MarkdownOverride, HtmlViewOverride],
    add: [
      MediaGallery,
      Timeline,
      BentoGrid,
      MathCanvas,
      MermaidView,
      LanguageCard,
      ConjugationGrid,
      CodeStepper,
    ],
  },
  functions: {
    add: stemFunctions,
  },
  actions: {
    add: [CopyToClipboardAction, SpeakAction, SaveToVaultAction],
  },
});
