import { createRuntime } from './runtime.js';

const runtime = createRuntime('api');
if (runtime.config.releaseSha) console.log(`API release ${runtime.config.releaseSha}.`);
export default runtime.app;
