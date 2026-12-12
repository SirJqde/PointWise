// Use WebGPU's asynchronous map instead of ORT's synchronous Dawn download.
export function readGpuLogits(session, ort) {
  const device = ort.env.webgpu.device;
  const original = session.run.bind(session);
  let staging;
  session.run = async (...args) => {
    const outputs = await original(...args);
    const logits = outputs.logits;
    if (!logits) return outputs;
    try {
      if (logits.location !== 'gpu-buffer' || logits.type !== 'float32') {
        throw new Error('Expected FP32 logits in a WebGPU buffer');
      }
      const bytes = logits.dims.reduce((length, dimension) => length * dimension, 4);
      if (!staging || staging.size < bytes) {
        staging?.destroy();
        staging = device.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      }
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(logits.gpuBuffer, 0, staging, 0, bytes);
      device.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ, 0, bytes);
      try {
        outputs.logits = new ort.Tensor('float32', new Float32Array(staging.getMappedRange(0, bytes).slice(0)), logits.dims);
      } finally { staging.unmap(); }
    } catch (error) {
      for (const output of Object.values(outputs)) if (output !== logits) output.dispose?.();
      throw error;
    } finally { logits.dispose(); }
    return outputs;
  };
  return () => {
    session.run = original;
    staging?.destroy();
  };
}
