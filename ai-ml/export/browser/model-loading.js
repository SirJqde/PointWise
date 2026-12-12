const externalBytes = new Map([
  ["embed_tokens_q4f16.onnx_data", 1590689792],
  ["decoder_model_merged_q4f16.onnx_data", 1519700992]
]);

export async function readExactBytes(response, size, progress = async () => {}) {
  if (!Number.isSafeInteger(size) || size < 0 || !response.body) throw new Error("Invalid external data stream");
  const length = response.headers.get("content-length");
  if (length !== null && Number(length) !== size) throw new Error("ONNX external data length header mismatch");
  let reader, scratch;
  try {
    reader = response.body.getReader({mode: "byob"});
    scratch = new ArrayBuffer(256 * 1024);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    reader = response.body.getReader();
  }
  try {
    await progress("allocation-start", 0);
    const bytes = new Uint8Array(size);
    await progress("allocation-ready", 0);
    let written = 0;
    let nextReport = 256 * 1024 ** 2;
    while (true) {
      const { done, value } = scratch
        ? await reader.read(new Uint8Array(scratch)) : await reader.read();
      if (done) break;
      if (scratch) scratch = value.buffer;
      if (written + value.byteLength > size) throw new Error("ONNX external data exceeded its expected length");
      bytes.set(value, written);
      written += value.byteLength;
      if (written >= nextReport) {
        await progress("read-progress", written);
        nextReport = written + 256 * 1024 ** 2;
      }
    }
    if (written !== size) throw new Error("ONNX external data ended before its expected length");
    await progress("read-complete", written);
    return bytes;
  } catch (error) {
    await reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export function configureBoundedModelLoading(env, emit = async () => {}) {
  const owned = new WeakSet();
  env.pointwiseModelLoading = {
    expectedSize(filename) {
      return externalBytes.get(filename.split("/").at(-1));
    },
    async external(filename, response) {
      const file = filename.split("/").at(-1);
      const size = externalBytes.get(file);
      if (size === undefined) return undefined;
      const data = await readExactBytes(response, size, (stage, bytes) => emit({ stage, file, bytes, expectedBytes: size }));
      owned.add(data);
      return data;
    },
    release(files) {
      let bytes = 0;
      for (const { data } of files ?? []) {
        if (!owned.delete(data)) continue;
        const length = data.byteLength;
        data.buffer.transfer(0);
        bytes += length;
      }
      return bytes;
    },
    emit
  };
}
