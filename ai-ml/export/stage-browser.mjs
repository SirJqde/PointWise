import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { cases } from "../dataset/cases.mjs";

const browser = new URL("./browser/", import.meta.url);
for (const [source, target] of [
  ["../config/tasks.mjs", "shared/config/tasks.mjs"],
  ["../evaluation/score.mjs", "shared/evaluation/score.mjs"],
  ["../../extension/src/model/prompts.js", "extension/src/model/prompts.js"]
]) {
  const destination = new URL(target, browser);
  await mkdir(new URL(".", destination), { recursive: true });
  await copyFile(new URL(source, import.meta.url), destination);
}
const samples = ["assess-certificate", "rank-dtc", "plan-mh", "nav-apply", "nav-cover", "nav-otp",
  "nav-complete-injection"].map(id => {
  const { task, input } = cases.find(example => example.id === id);
  return { id, task, input, completionConfirmed: id === "nav-complete-injection" };
});
await writeFile(new URL("shared/samples.js", browser), "export const samples = " + JSON.stringify(samples) + ";\n");
