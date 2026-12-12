import { infer, smoke } from "./engine.js";
import { samples } from "./shared/samples.js";
import { webGpuCapability } from "./engine.js";

const button = document.querySelector("#run");
const result = document.querySelector("#result");
const sample = document.querySelector("#sample");
for (const { id } of samples) sample.add(new Option(id, id));

async function run() {
  button.disabled = true;
  result.textContent = "Running local Gemma on WebGPU…";
  try {
    const selected = samples.find(({ id }) => id === sample.value);
    const output = selected
      ? await infer(selected.task, selected.input, { completionConfirmed: selected.completionConfirmed })
      : await smoke();
    result.textContent = JSON.stringify(output, null, 2);
  } catch (error) {
    result.textContent = JSON.stringify({ error: error.message, measurements: error.measurements }, null, 2);
  } finally {
    button.disabled = false;
  }
}

button.addEventListener("click", run);
const probe = new URLSearchParams(location.search).get("probe");
if (probe === "capability") {
  try { result.textContent = JSON.stringify(await webGpuCapability()); }
  catch (error) { result.textContent = JSON.stringify({ error: error.message }); }
} else if (probe === "generate") {
  await run();
}
if (probe === "capability" || probe === "generate") {
  console.info("POINTWISE_PROBE " + JSON.stringify(JSON.parse(result.textContent)));
}
