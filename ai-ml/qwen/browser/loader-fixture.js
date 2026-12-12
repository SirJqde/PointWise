export async function checkLoader({ emit, local, wasmPaths }) {
  const ort = await import(local('runtime-jspi/ort.jspi.mjs'));
  Object.assign(ort.env.wasm, { wasmPaths, numThreads: 1, proxy: false });
  const response = await fetch(local('fixture/fixture.weights'));
  const blob = await response.blob();
  if (blob.size !== 24576) throw new Error('Invalid fixture initializer size');
  const slice = blob.slice.bind(blob);
  const ranges = [];
  blob.slice = (start, end) => {
    ranges.push([start, end]);
    void emit('fixture-range', { start, end }).catch(() => {});
    return slice(start, end);
  };
  blob.arrayBuffer = () => { throw new Error('ORT attempted to flatten the fixture Blob'); };
  const model = await (await fetch(local('fixture/fixture.onnx'))).arrayBuffer();
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ['webgpu'],
    preferredOutputLocation: 'gpu-buffer',
    externalData: [{ path: 'fixture.weights', data: blob }]
  });
  try {
    const device = ort.env.webgpu.device;
    if (!ranges.some(([start, end]) => start === 0 && end === 24576)) throw new Error('JSPI range path was not exercised');
    for (const row of [0, 91, 191]) {
      const data = new Float16Array(192);
      data[row] = 1;
      const input = new ort.Tensor('float16', data, [1, 192]);
      let output;
      try {
        ({ output } = await session.run({ input }));
        const staging = device.createBuffer({ size: 128, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        let values;
        try {
          const encoder = device.createCommandEncoder();
          encoder.copyBufferToBuffer(output.gpuBuffer, 0, staging, 0, 128);
          device.queue.submit([encoder.finish()]);
          await staging.mapAsync(GPUMapMode.READ);
          values = new Float16Array(staging.getMappedRange().slice(0));
        } finally { staging.destroy(); }
        for (let i = 0; i < values.length; i++) {
          const expected = ((row * 64 + i) % 127 - 63) / 16;
          if (values[i] !== expected) throw new Error(`Incorrect uploaded FP16 value at [${row}, ${i}]`);
        }
      } finally {
        input.dispose();
        output?.dispose();
      }
    }
    await emit('fixture-passed', { ranges, rows: 3, exactElements: 192 });
  } finally { await session.release(); }
}
