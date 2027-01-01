/** Explicit WEST @4 record-only launcher. No build and no default entry. */
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {recordDawnWestRoundtripReviewedBuild} from './r2-dawn-bookmark-bundle-manifest.ts';
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  process.exitCode=recordDawnWestRoundtripReviewedBuild(process.argv.slice(2));
