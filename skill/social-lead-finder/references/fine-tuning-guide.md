# Optional: making the local Llama sound like your business

**You probably don't need this.** If you chose the free local Llama for drafting, the stock
`llama3.1:8b` model already writes good replies for most businesses, because every request
includes your business details, offerings, ideal customer and the reply rules. Social Lead
Finder never fine-tunes anything and never asks you to. Every draft is reviewed by you before
it is posted anyway.

This page is for people who still want drafts that know their specifics better. It lists the
options in the order worth trying them: free and quick first, real training last.

---

## Step 1: no-training improvements (try these first)

These take minutes, cost nothing and fix most "too generic" drafts.

1. **Richer settings.** In `leadfinder/config.json`, expand `business.description`,
   `offerings` and `subjectMatter` with the facts customers ask about: what you offer, how it
   works, typical timelines, what makes you different. Every draft sees them.
2. **Voice examples.** Paste 2-5 replies you wrote yourself into `reply.examples`. The model
   copies your tone and structure, not the content:
   ```json
   "reply": { "examples": ["Great question! Most people see results after ...", "Honestly, it depends on ..."] }
   ```
3. **A bigger model.** If your computer has the memory, `llama3.3:70b` is noticeably better.
   On 8 GB laptops, `llama3.2:3b` is faster but needs more editing.
4. **Your own Ollama variant with built-in knowledge.** Create a file named `Modelfile`:
   ```
   FROM llama3.1:8b
   SYSTEM """You work at Acme Dog Training in Leeds. Key facts: puppy classes run 6 weeks,
   small groups of 6, positive-reinforcement methods only, first consultation is free."""
   ```
   Run `ollama create acme-llama -f Modelfile` and set `"model": "acme-llama"` under `llm`.
   No training is involved, and you can edit and recreate it any time.

## Step 2: decide whether to fine-tune

Fine-tune only if, after step 1, drafts still miss facts that live in your documents or still
don't sound like you. Fine-tuning teaches style and recurring knowledge well. It is poor at
exact, changing facts like prices and opening hours: keep those in the settings.

You need:
- **300-2,000 good question-and-answer examples.** Quality beats quantity, and 300 excellent
  pairs beat 3,000 sloppy ones.
- **An hour or two of your time**, mostly for reviewing the examples.
- **A GPU for 15-90 minutes.** Google Colab's free one is enough.

## Step 3: build the training examples

The training file is JSONL: one conversation per line.

```json
{"messages": [{"role": "system", "content": "You are an expert at Acme Dog Training."}, {"role": "user", "content": "How long does puppy crate training take?"}, {"role": "assistant", "content": "Most puppies settle in 1-3 weeks if ..."}]}
```

Good sources:
- **Your own best replies** to customer questions, in emails, DMs or forum answers. This is the
  most valuable source because it is your real voice.
- **Your FAQ, service pages, brochures and guides.** Turn each topic into a few realistic
  questions with the answer you would give.
- **Questions the skill already found** (`leadfinder/questions.json`) with the replies you posted
  (`finalText`), once you have used it for a while.

To speed things up, ask your AI agent: *"Turn these documents into 300 realistic customer
questions with answers in my voice, as JSONL in the chat format above."* Your local Llama can
do the same in batches. Either way, **read every pair**: delete wrong or vague ones, and fix
answers so they say exactly what you would say.

Leave out customer names, contact details, health records and anything else private. A model
can repeat what it was trained on.

## Step 4: pick where to train

| Option | Cost | Skill needed | Notes |
|---|---|---|---|
| **Unsloth notebook on Google Colab** (recommended) | Free (T4 GPU) | Low: upload a file, press Run all | Unsloth's free "Llama 3.1 (8B)" notebooks train a LoRA adapter and export a GGUF file for Ollama. See docs.unsloth.ai, under Notebooks. |
| **Your own PC with an NVIDIA GPU (8 GB+)** | Free | Medium | Same Unsloth steps run locally; LLaMA-Factory adds a point-and-click web UI. |
| **A hosted fine-tuning service** | Usually a few dollars per run | Low | Several GPU clouds offer Llama 3.1 8B LoRA fine-tuning. Pick one that lets you **download** the adapter or merged weights; otherwise you cannot run the result in Ollama. |

Good default settings for an 8B model:
- LoRA rank 16
- 1-2 epochs
- learning rate 2e-4
- maximum sequence length 2,048

Watch the training loss: it should fall and then level off, typically between 0.5 and 1.2. If it
heads towards 0, the model is memorising the examples, so train for fewer epochs.

## Step 5: load the result into Ollama

- **If you have a `.gguf` file** (what Unsloth exports), put it in a folder with a `Modelfile`
  containing `FROM ./your-file.gguf`.
- **If you have a LoRA adapter folder**, put it next to a `Modelfile` containing
  `FROM llama3.1:8b` and `ADAPTER ./adapter-folder`.

Then:

```bash
ollama create my-business-llama -f Modelfile
ollama run my-business-llama "How long does puppy crate training take?"
```

## Step 6: compare before switching

Draft the same questions with both models and compare them in the review page:

```bash
node scripts/draft.js run --top 5 --model my-business-llama --redo
```

Switch (`"model": "my-business-llama"` under `llm`) only if the new drafts are clearly better.
All reply rules still apply, because they are sent with every request. They cover no invented
results, disclosure, no links, and platform lengths.

## Good to know

- **Retrain only when your offer or voice changes.** For new prices or services, update the
  settings instead.
- **Licence:** Llama 3.1 is under the Llama 3.1 Community License. Most businesses may use
  fine-tuned versions commercially. Keep the licence with any model you share, and follow Meta's
  acceptable-use policy.
