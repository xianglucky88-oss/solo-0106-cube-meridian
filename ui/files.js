import {report} from '../domain/report.js';
import {saveJson} from './save.js';
export function writeReport(result){saveJson(report(result),'经线方盒-拓扑.json');}
