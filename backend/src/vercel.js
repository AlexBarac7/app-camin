import { waitUntil } from '@vercel/functions';
import { createRuntime } from './runtime.js';

const runtime = createRuntime('api', { waitUntil });
if (runtime.config.releaseSha) console.log(`API release ${runtime.config.releaseSha}.`);
export default runtime.app;
