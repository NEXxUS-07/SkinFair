# Local AI with Ollama (optional)

SkinFair can use a language model that runs on your own computer through [Ollama](https://ollama.com).
Nothing is sent to the internet. It is used for:

* **Assistant answers**: the chat button. These answers go through the same safety checks as the built-in assistant:
  no medicine doses, no "you have cancer" statements, and urgent results always say "see a doctor".
  If the model's answer breaks a rule twice, the app uses its built-in answer instead.
* **Summaries**: a short clinician note or patient-friendly summary of an analysis (*New Analysis → Actions → Summary*).
* **Vision second opinion**: optional, off by default. A general vision model's guess shown next to the classifier's result.

Without Ollama everything still works: the assistant uses its built-in knowledge base (or Claude if an API key is set),
and summaries use a fixed template.

## Install on Arch Linux

```bash
sudo pacman -S ollama            # CPU
# or: sudo pacman -S ollama-cuda (NVIDIA)  /  ollama-rocm (AMD)
sudo systemctl enable --now ollama
ollama pull llama3.2:3b          # text model, about 2 GB (good on 8 GB RAM)
ollama pull qwen2.5vl:7b         # optional vision model, about 6 GB (needs 16 GB RAM)
ollama list                      # check what is installed
```

Other distributions: `curl -fsSL https://ollama.com/install.sh | sh`. Windows / macOS: download the app from ollama.com.

Smaller or larger models work too: `qwen2.5:1.5b` (fast, weaker), `llama3.1:8b` or `qwen2.5:7b` (better, needs ~8 GB free RAM).
Vision: `llava:7b`, `gemma3:4b`, `llama3.2-vision:11b`.

## Turn it on

1. Sign in as a **super admin** → *Admin console → Local AI*.
2. Keep the address `http://127.0.0.1:11434` and press **Test connection**. The installed models appear in the lists;
   models that can read images are marked as vision models.
3. Pick a text model, switch **Use Ollama** on, choose *assistant* and/or *summaries*, and **Save**.

## Vision second opinion: evaluate before you trust it

General-purpose vision models are not trained on dermoscopy images and are usually far weaker than the trained
classifier. Before switching the second opinion on:

1. Choose the vision model and press **Evaluate on test images**. The app runs it on 10 held-out HAM10000 test images
   per class (70 in total, never seen in training) and runs SkinFair's classifier on the same images.
2. The card shows balanced accuracy for both. If the vision model is **worse**, the second opinion is switched off
   automatically. You can still switch it on knowingly; every result is then labelled with the evaluation numbers.

The second opinion never changes the classifier's answer, is not saved as the result, and makes each analysis slower
(the app waits up to 60 seconds for the vision model).

## Troubleshooting

| Message | Fix |
| --- | --- |
| *Ollama is not running at …* | `sudo systemctl start ollama`, or run `ollama serve` in a terminal |
| *0 models installed* | `ollama pull llama3.2:3b` |
| Answers are slow | Use a smaller model, or close other programs; the first answer after a pause loads the model (10–30 s) |
| Ollama on another machine | Start it with `OLLAMA_HOST=0.0.0.0 ollama serve` there and enter `http://<that-ip>:11434` |
