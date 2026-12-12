async function snapshot(tensor, device, tail) {
  const count = tensor.dims.reduce((size, dim) => size * dim, 1);
  const countToRead = Math.min(count, tail);
  const width = tensor.type === 'float16' ? 2 : 4;
  if (tensor.location !== 'gpu-buffer') return (await tensor.getData()).slice(-countToRead);
  const bytes = countToRead * width;
  const staging = device.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(tensor.gpuBuffer, (count - countToRead) * width, staging, 0, bytes);
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const array = staging.getMappedRange().slice(0);
    return tensor.type === 'float16' ? new Float16Array(array) : new Float32Array(array);
  } finally { staging.destroy(); }
}

function compare(values, reference) {
  let errorSquared = 0, expectedSquared = 0, actualSquared = 0, product = 0, maxAbs = 0;
  for (const [i, expected] of reference.sample.entries()) {
    const actual = values[i * reference.stride];
    const error = actual - expected;
    errorSquared += error * error;
    expectedSquared += expected * expected;
    actualSquared += actual * actual;
    product += expected * actual;
    maxAbs = Math.max(maxAbs, Math.abs(error));
  }
  return { maxAbs, relativeRMSE: Math.sqrt(errorSquared / expectedSquared),
    cosine: product / Math.sqrt(expectedSquared * actualSquared), referenceTopId: reference.topId };
}

export async function traceDecoder({ session, ort, promptIds, emit, reference }) {
  const device = ort.env.webgpu.device;
  const keys = session.inputNames.filter(name => name.startsWith('past_key_values.'));
  const input = (values, dims = [1, values.length]) => new ort.Tensor('int64', BigInt64Array.from(values, BigInt), dims);
  const continuation = [73594, 2236];
  const taps = {
    embedding: ['/model/embed_tokens/Gather_output_0', 1536],
    residual: ['/model/layers.27/Add_1_output_0', 1536],
    rmsStatistic: ['pw_trace_rms_stat', 1],
    hidden: ['pw_final_hidden', 1536],
    logits: ['logits', 151936],
    key0: ['present.0.key', 128],
    value27: ['present.27.value', 128]
  };
  for (const cached of [true, false]) {
    let past = {};
    let length = 0;
    try {
      for (let step = 0; step < 3; step++) {
        const ids = cached && step ? continuation.slice(step - 1, step) : [...promptIds, ...continuation.slice(0, step)];
        const previous = cached ? length : 0;
        const feeds = {
          input_ids: input(ids), position_ids: input(ids.map((_, i) => previous + i)),
          attention_mask: input(Array(previous + ids.length).fill(1))
        };
        for (const key of keys) feeds[key] = past[key] ?? new ort.Tensor('float32', new Float32Array(), [1, 2, 0, 128]);
        let outputs;
        try { outputs = await session.run(feeds); }
        finally {
          for (const tensor of Object.values(feeds)) tensor.dispose();
          past = {};
        }
        try {
          const summary = {};
          for (const [label, [key, size]] of Object.entries(taps)) {
            const values = await snapshot(outputs[key], device, size);
            let topId = 0, nonzero = 0, nonfinite = 0, maxAbs = 0;
            for (let i = 0; i < values.length; i++) {
              if (!Number.isFinite(values[i])) nonfinite++;
              if (values[i] !== 0) nonzero++;
              maxAbs = Math.max(maxAbs, Math.abs(values[i]));
              if (values[i] > values[topId]) topId = i;
            }
            summary[label] = { nonzero, nonfinite, maxAbs, topId, top: values[topId], head: Array.from(values.slice(0, 8)),
              ...(label === 'residual' && { squareSum: values.reduce((total, value) => total + value * value, 0) }) };
            if (reference?.[step]?.[label]) summary[label].reference = compare(values, reference[step][label]);
          }
          await emit('decoder-step', { cached, step, summary });
          if (cached) for (const key of keys) {
            const name = key.replace('past_key_values.', 'present.');
            past[key] = outputs[name];
            delete outputs[name];
          }
        } finally {
          for (const tensor of Object.values(outputs)) tensor.dispose();
        }
        length += ids.length;
      }
    } finally {
      for (const tensor of Object.values(past)) tensor.dispose();
    }
  }
}
