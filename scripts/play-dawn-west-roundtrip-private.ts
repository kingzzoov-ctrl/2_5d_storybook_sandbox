/** Explicit v4 operator launcher; import alone reads no credential or file. */
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {runDawnWestRoundtripPrivateOperator} from './play-dawn-bookmark-private.ts';
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  process.exitCode=await runDawnWestRoundtripPrivateOperator(process.argv.slice(2));
