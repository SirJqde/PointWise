from pathlib import Path
import unittest

from train_qlora import IGNORE, TURN_END, encode_record, pad_batch, read_data, semantic_checks


class TemplateStub:
    prefix = "<bos><|turn>system\nSchema<turn|>\n<|turn>user\nExample<turn|>\n<|turn>model\n"

    def apply_chat_template(self, messages, *, tokenize, enable_thinking, add_generation_prompt):
        if tokenize or enable_thinking:
            raise AssertionError("Expected non-thinking template rendering")
        return self.prefix if add_generation_prompt else self.prefix + messages[-1]["content"] + TURN_END + "\n"

    def encode(self, text, *, add_special_tokens, truncation):
        if add_special_tokens or truncation:
            raise AssertionError("Encoding must preserve the exact turn")
        if text.endswith(TURN_END):
            return list(map(ord, text[:-len(TURN_END)])) + [-1]
        return list(map(ord, text))

    def convert_tokens_to_ids(self, token):
        return -1 if token == TURN_END else None

    def decode(self, ids, **_kwargs):
        return "".join(TURN_END if token == -1 else chr(token) for token in ids)


class TrainingTests(unittest.TestCase):
    def setUp(self):
        self.tokenizer = TemplateStub()
        self.record = {"messages": [
            {"role": "system", "content": "Schema"},
            {"role": "user", "content": "Example"},
            {"role": "assistant", "content": '{"status":"complete"}'},
        ]}

    def test_only_answer_and_turn_end_receive_loss_and_padding_is_ignored(self):
        encoded = encode_record(self.tokenizer, self.record)
        self.assertEqual(encoded["labels"][:len(self.tokenizer.prefix)], [IGNORE] * len(self.tokenizer.prefix))
        supervised = [token for token in encoded["labels"] if token != IGNORE]
        self.assertEqual(self.tokenizer.decode(supervised), '{"status":"complete"}' + TURN_END)
        short = {key: value[:-1] for key, value in encoded.items()}
        padded = pad_batch([short, encoded], 0)
        self.assertEqual(padded["labels"][0][-1], IGNORE)
        self.assertEqual(padded["attention_mask"][0][-1], 0)

    def test_preflight_rejects_length_and_template_mismatch(self):
        self.tokenizer.prefix = "x" * 2048
        with self.assertRaisesRegex(ValueError, "exceeds"):
            encode_record(self.tokenizer, self.record)
        self.tokenizer.decode = lambda ids, **kwargs: ""
        with self.assertRaisesRegex(ValueError, "mask"):
            encode_record(self.tokenizer, self.record)

    def test_real_exports_match_manifest_and_null_targets_are_explicit(self):
        splits, _ = read_data(Path(__file__).resolve().parents[1] / "data")
        self.assertEqual({key: len(rows) for key, rows in splits.items()},
                         {"train": 400, "validation": 50, "test": 50})
        expected = {"status": "complete", "actionType": "read", "targetId": None}
        self.assertFalse(semantic_checks("next_action", {"status": "complete", "actionType": "read"}, expected)["target"])
        self.assertTrue(all(semantic_checks("next_action", expected, expected).values()))


if __name__ == "__main__":
    unittest.main()
