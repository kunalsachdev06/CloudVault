import {readFile,writeFile} from 'node:fs/promises';
import {zipSync,strToU8} from 'fflate';
await writeFile('dist/storage-worker.zip',zipSync({'storage-worker.js':new Uint8Array(await readFile('dist/jobs/storage-worker.js')),'package.json':strToU8(JSON.stringify({type:'module'}))}));
console.log('Lambda package ready: dist/storage-worker.zip. Handler: storage-worker.handler');
