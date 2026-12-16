from pathlib import Path

from huggingface_hub import hf_hub_download, snapshot_download

root = Path.home() / ".cache/apartment-dust"
for name, repo, revision in [
    ("dust", "mlx-community/dust-research-v1-2b-6bit", "da50583ca65d6ef57589349dfc9dc3bb39859480"),
    (
        "nemo",
        "MrKingLollipop/NVIDIA-Nemotron-3.5-Decision-8B-MLX-4bit",
        "7351e98aaa142f29df5aa1180bc221b864e92596",
    ),
]:
    snapshot_download(repo, revision=revision, local_dir=root / name)


for file in ["Qwen3.5-2B-Q8_0.gguf", "mmproj-F16.gguf"]:
    existing = (
        Path.home()
        / ".cache/genie-models"
        / ("Qwen3.5-2B-mmproj-F16.gguf" if file.startswith("mmproj") else file)
    )
    target = root / file
    if existing.is_file():
        target.unlink(missing_ok=True)
        target.symlink_to(existing)
    else:
        if target.is_symlink():
            target.unlink()
        hf_hub_download(
            "unsloth/Qwen3.5-2B-GGUF",
            file,
            revision="f6d5376be1edb4d416d56da11e5397a961aca8ae",
            local_dir=root,
        )
