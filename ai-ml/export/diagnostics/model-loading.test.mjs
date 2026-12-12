import assert from "node:assert/strict";
import test from "node:test";
import { configureBoundedModelLoading, readExactBytes } from "../browser/model-loading.js";

function response(chunks, length) {
  const bytes = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
      controller.close();
    }
  });
  return new Response(bytes, { headers: length === undefined ? {} : { "content-length": String(length) } });
}

test("bounded reads preserve every external weight byte and persist allocation markers", async () => {
  const events = [];
  const source = response([[1, 2], [3], [4]], 4);
  source.arrayBuffer = () => { throw new Error("Whole response was buffered"); };
  assert.deepEqual(await readExactBytes(source, 4, (...event) => events.push(event)), new Uint8Array([1, 2, 3, 4]));
  assert.deepEqual(events, [["allocation-start", 0], ["allocation-ready", 0], ["read-complete", 4]]);
});

test("truncated, oversized and incorrectly advertised data fail visibly", async () => {
  await assert.rejects(readExactBytes(response([[1, 2]]), 3), /ended before/);
  await assert.rejects(readExactBytes(response([[1, 2, 3]]), 2), /exceeded/);
  await assert.rejects(readExactBytes(response([[1]], 3), 2), /header mismatch/);
  const env = {};
  configureBoundedModelLoading(env);
  assert.equal(await env.pointwiseModelLoading.external("tokenizer.json", response([[1]])), undefined);
});

test("byte streams reuse bounded BYOB storage and preserve bytes across short reads", async () => {
  let count = 0;
  const stream = new ReadableStream({
    type: "bytes",
    pull(controller) {
      const request = controller.byobRequest;
      assert.equal(request.view.byteLength, 256 * 1024);
      request.view[0] = ++count;
      request.respond(1);
      if (count === 4) controller.close();
    }
  });
  assert.deepEqual(await readExactBytes(new Response(stream), 4), Uint8Array.of(1, 2, 3, 4));
  const env = {};
  configureBoundedModelLoading(env);
  const borrowed = Uint8Array.of(7);
  assert.equal(env.pointwiseModelLoading.release([{data: borrowed}]), 0);
  assert.equal(borrowed[0], 7);
});
