"""Redraw official model scores: run with a matplotlib venv's python -I.

Source: https://arxiv.org/html/2611.27673v2, Tables 2 and 3.
The comparison is a subset of the report, not a ranking of every evaluated model.
"""

import warnings
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.ft2font import FT2Font
from matplotlib.patches import Patch
from matplotlib.text import Text
from PIL import Image

# Table 2: first (TransRubric) score in EN↔XX and ZH↔XX, 33-language set.
# Table 3: WildMTBench-202611 and IFMTBench Total (not Simple/Complex).
# T retains the report's thinking-mode marker; all other rows are non-thinking.
SCORES = {
    "Hy-MT3-1.8B": (88.18, 85.89, 84.45, 68.34),
    "Hy-MT3-7B": (93.64, 92.30, 89.09, 83.66),
    "Hy-MT3-30B-A3B": (94.82, 94.06, 91.30, 86.66),
    "GPT-6.1-Sol T": (95.17, 94.08, 92.50, 88.38),
    "Claude-Opus-5.5 T": (95.05, 94.07, 92.09, 82.82),
    "Gemini-4-Argon T": (94.60, 93.58, 90.30, 89.68),
    "Hy-MT2-30B-A3B": (92.06, 90.42, 83.62, 83.35),
    "Qwen3.8-27B": (85.44, 83.60, 85.46, 79.52),
    "Qwen3.6-35B-A3B": (89.35, 87.28, 84.53, 74.75),
    "Gemma4-31B": (93.23, 90.69, 84.77, 79.81),
    "Index-Translate-35B-A3B": (93.00, 90.61, 86.47, 78.96),
    "Tower-Plus-72B": (80.29, 79.59, 84.55, 76.72),
}
APP_COLORS = {
    "Hy-MT3-1.8B": "#8b68ef",
    "Hy-MT3-7B": "#6021bf",
    "Hy-MT3-30B-A3B": "#3f117f",
}
CLOUD = {"GPT-6.1-Sol T", "Claude-Opus-5.5 T", "Gemini-4-Argon T"}
CLOUD_COLOR = "#99a6bb"
OTHER_COLOR = "#32ad91"

TEXT = {
    "en": {
        "title": "Offline translation quality — Tencent Hy-MT3",
        "subtitle": "WhisperSubTranslate offers 1.8B (default), 7B and 30B-A3B. Official base-model scores; app quantization can change results. Higher = better.",
        "legend": [
            "Hy-MT3-1.8B — default",
            "Hy-MT3-7B — optional",
            "Hy-MT3-30B-A3B — optional",
            "Cloud API",
            "Other open model",
        ],
        "app": "on-device",
        "cloud": "cloud API",
        "other": "not bundled",
        "axis": "Score (0–100)",
        "panels": [
            "FLORES-200 · EN ↔ XX",
            "FLORES-200 · ZH ↔ XX",
            "WildMTBench-202611",
            "IFMTBench · Total",
        ],
        "details": [
            "33-language set · TransRubric · Table 2",
            "33-language set · TransRubric · Table 2",
            "Real-world translation · TransRubric · Table 3",
            "Instruction following · official rules / judge · Table 3",
        ],
        "scope": "Selected comparisons. EN ↔ XX excludes Chinese; ZH ↔ XX includes English. T = thinking mode; unmarked = non-thinking.",
        "source": "Chart redrawn from Tencent's official report (arXiv 2611.27673v2), Tables 2 and 3. Values measure the underlying model, not an app re-benchmark.",
    },
    "ko": {
        "title": "오프라인 번역 품질 — Tencent Hy-MT3",
        "subtitle": "WhisperSubTranslate 제공 모델: 1.8B(기본), 7B, 30B-A3B. 공식 원본 모델 점수이며 앱의 양자화에 따라 달라질 수 있습니다. 높을수록 좋음.",
        "legend": [
            "Hy-MT3-1.8B — 기본",
            "Hy-MT3-7B — 선택",
            "Hy-MT3-30B-A3B — 선택",
            "클라우드 API",
            "기타 공개 모델",
        ],
        "app": "기기 내 실행",
        "cloud": "클라우드 API",
        "other": "앱 미제공",
        "axis": "점수 (0–100)",
        "panels": [
            "FLORES-200 · EN ↔ XX",
            "FLORES-200 · ZH ↔ XX",
            "WildMTBench-202611",
            "IFMTBench · 전체",
        ],
        "details": [
            "33개 언어 · TransRubric · 표 2",
            "33개 언어 · TransRubric · 표 2",
            "실제 환경 번역 · TransRubric · 표 3",
            "지시 준수 · 공식 규칙 / 평가 모델 · 표 3",
        ],
        "scope": "일부 모델 비교. EN ↔ XX는 중국어 제외, ZH ↔ XX는 영어 포함. T = 사고 모드, 표시 없음 = 비사고 모드.",
        "source": "Tencent 공식 보고서(arXiv 2611.27673v2)의 표 2·3을 바탕으로 다시 그린 차트. 모델 자체의 점수이며 앱을 재측정한 결과가 아닙니다.",
    },
    "ja": {
        "title": "オフライン翻訳品質 — Tencent Hy-MT3",
        "subtitle": "WhisperSubTranslate の提供モデル: 1.8B（既定）、7B、30B-A3B。公式の元モデルのスコアであり、アプリの量子化で変わる場合があります。高いほど良好。",
        "legend": [
            "Hy-MT3-1.8B — 既定",
            "Hy-MT3-7B — 任意",
            "Hy-MT3-30B-A3B — 任意",
            "クラウド API",
            "その他の公開モデル",
        ],
        "app": "端末内で実行",
        "cloud": "クラウド API",
        "other": "アプリ未提供",
        "axis": "スコア (0–100)",
        "panels": [
            "FLORES-200 · EN ↔ XX",
            "FLORES-200 · ZH ↔ XX",
            "WildMTBench-202611",
            "IFMTBench · 全体",
        ],
        "details": [
            "33言語 · TransRubric · 表2",
            "33言語 · TransRubric · 表2",
            "実環境の翻訳 · TransRubric · 表3",
            "指示への追従 · 公式ルール / 評価モデル · 表3",
        ],
        "scope": "一部モデルの比較。EN ↔ XX は中国語を除外、ZH ↔ XX は英語を含む。T = 思考モード、無印 = 非思考モード。",
        "source": "Tencent 公式レポート（arXiv 2611.27673v2）の表2・3から再作図。値はモデル自体の評価であり、アプリの再測定ではありません。",
    },
    "zh": {
        "title": "离线翻译质量 — Tencent Hy-MT3",
        "subtitle": "WhisperSubTranslate 提供 1.8B（默认）、7B 和 30B-A3B。官方原始模型分数；应用中的量化可能影响结果。分数越高越好。",
        "legend": [
            "Hy-MT3-1.8B — 默认",
            "Hy-MT3-7B — 可选",
            "Hy-MT3-30B-A3B — 可选",
            "云端 API",
            "其他开放模型",
        ],
        "app": "本机运行",
        "cloud": "云端 API",
        "other": "应用未提供",
        "axis": "分数 (0–100)",
        "panels": [
            "FLORES-200 · EN ↔ XX",
            "FLORES-200 · ZH ↔ XX",
            "WildMTBench-202611",
            "IFMTBench · 总分",
        ],
        "details": [
            "33种语言 · TransRubric · 表2",
            "33种语言 · TransRubric · 表2",
            "真实场景翻译 · TransRubric · 表3",
            "指令遵循 · 官方规则 / 评审模型 · 表3",
        ],
        "scope": "部分模型对比。EN ↔ XX 不含中文；ZH ↔ XX 包含英文。T = 思考模式；无标记 = 非思考模式。",
        "source": "根据 Tencent 官方报告（arXiv 2611.27673v2）表2和表3重新绘制。数值衡量模型本身，并非应用的重新测试结果。",
    },
    "pl": {
        "title": "Jakość tłumaczenia offline — Tencent Hy-MT3",
        "subtitle": "WhisperSubTranslate oferuje 1.8B (domyślny), 7B i 30B-A3B. Oficjalne wyniki modeli bazowych; kwantyzacja w aplikacji może je zmienić. Więcej = lepiej.",
        "legend": [
            "Hy-MT3-1.8B — domyślny",
            "Hy-MT3-7B — opcjonalny",
            "Hy-MT3-30B-A3B — opcjonalny",
            "API w chmurze",
            "Inny otwarty model",
        ],
        "app": "lokalnie",
        "cloud": "API w chmurze",
        "other": "poza aplikacją",
        "axis": "Wynik (0–100)",
        "panels": [
            "FLORES-200 · EN ↔ XX",
            "FLORES-200 · ZH ↔ XX",
            "WildMTBench-202611",
            "IFMTBench · Ogółem",
        ],
        "details": [
            "33 języki · TransRubric · tabela 2",
            "33 języki · TransRubric · tabela 2",
            "Tłumaczenie w praktyce · TransRubric · tabela 3",
            "Wykonywanie instrukcji · oficjalne reguły / ocena · tabela 3",
        ],
        "scope": "Wybrane porównania. EN ↔ XX pomija chiński; ZH ↔ XX obejmuje angielski. T = tryb rozumowania; brak oznaczenia = bez rozumowania.",
        "source": "Wykres odtworzony z oficjalnego raportu Tencent (arXiv 2611.27673v2), tabele 2 i 3. Wyniki dotyczą modelu, nie ponownego testu aplikacji.",
    },
}


def color(model):
    return APP_COLORS.get(model, CLOUD_COLOR if model in CLOUD else OTHER_COLOR)


def draw(language, output):
    text = TEXT[language]
    # Validate both font families: Noto Sans CJK alone lacks Polish glyphs.
    families = ["Noto Sans", "Noto Sans CJK JP"]
    glyphs = set()
    for family in families:
        font = font_manager.findfont(family, fallback_to_default=False)
        glyphs.update(FT2Font(font).get_charmap())
    content = "".join(str(value) for value in text.values()) + "".join(SCORES)
    missing = {c for c in content if not c.isspace() and ord(c) not in glyphs}
    if missing:
        raise ValueError(f"Missing font glyphs: {missing}")
    plt.rcParams.update(
        {
            "font.family": families,
            "font.size": 10,
            "text.color": "#19232f",
            "axes.labelcolor": "#586574",
        }
    )
    fig, axes = plt.subplots(2, 2, figsize=(16, 12.4), dpi=200)
    fig.subplots_adjust(
        left=0.065, right=0.985, bottom=0.158, top=0.80, wspace=0.16, hspace=0.78
    )
    fig.suptitle(text["title"], y=0.98, fontsize=23, fontweight="bold")
    fig.text(0.5, 0.933, text["subtitle"], ha="center", fontsize=10, color="#586574")
    handles = [
        Patch(facecolor=c, label=label)
        for c, label in zip(
            [*APP_COLORS.values(), CLOUD_COLOR, OTHER_COLOR],
            text["legend"],
            strict=True,
        )
    ]
    fig.legend(
        handles=handles,
        loc="upper center",
        bbox_to_anchor=(0.5, 0.90),
        ncol=5,
        frameon=False,
        fontsize=9,
        columnspacing=1.7,
    )
    for i, ax in enumerate(axes.flat):
        models = sorted(SCORES, key=lambda name: SCORES[name][i], reverse=True)
        values = [SCORES[name][i] for name in models]
        bars = ax.bar(
            range(len(models)),
            values,
            color=[color(m) for m in models],
            width=0.74,
            zorder=3,
        )
        ax.set_ylim([60, 70, 70, 50][i], 100)
        ax.set_ylabel(text["axis"])
        ax.set_title(
            text["panels"][i], loc="left", fontsize=17, fontweight="bold", pad=28
        )
        ax.text(
            0,
            1.015,
            text["details"][i],
            transform=ax.transAxes,
            fontsize=9,
            color="#788493",
        )
        labels = [
            f"{m}\n{text['app'] if m in APP_COLORS else text['cloud'] if m in CLOUD else text['other']}"
            for m in models
        ]
        ax.set_xticks(range(len(models)), labels, rotation=43, ha="right", fontsize=8)
        ax.tick_params(axis="y", labelsize=8, colors="#788493")
        ax.grid(axis="y", color="#e3e8ee", linewidth=0.8, zorder=0)
        for side in ["top", "right"]:
            ax.spines[side].set_visible(False)
        for side in ["left", "bottom"]:
            ax.spines[side].set_color("#cfd7e1")
        for bar, model, value, label in zip(
            bars, models, values, ax.get_xticklabels(), strict=True
        ):
            offered = model in APP_COLORS
            label.set_color(
                color(model) if offered or model not in CLOUD else "#788493"
            )
            label.set_fontweight("bold" if offered else "normal")
            ax.text(
                bar.get_x() + bar.get_width() / 2,
                value + 0.45,
                f"{value:.2f}",
                ha="center",
                fontsize=8,
                color=color(model) if offered else "#586574",
                fontweight="bold" if offered else "normal",
            )
            if offered:
                bar.set_edgecolor(color(model))
                bar.set_linewidth(1.8)
                ax.plot(
                    bar.get_x() + bar.get_width() / 2,
                    value + 0.07 * (ax.get_ylim()[1] - ax.get_ylim()[0]),
                    marker="v",
                    color=color(model),
                    markersize=6,
                    clip_on=False,
                )
    fig.text(0.5, 0.045, text["scope"], ha="center", fontsize=8, color="#788493")
    fig.text(0.5, 0.022, text["source"], ha="center", fontsize=8, color="#788493")
    canvas = FigureCanvasAgg(fig)
    canvas.draw()
    # Reject clipped text as well as missing glyph warnings, including footer/legend.
    renderer = canvas.get_renderer()
    for artist in fig.findobj(Text):
        if isinstance(artist, Text) and artist.get_visible() and artist.get_text():
            box = artist.get_window_extent(renderer)
            if box.x0 < 0 or box.y0 < 0 or box.x1 > 3200 or box.y1 > 2480:
                raise ValueError(f"Text outside image: {artist.get_text()}")
    fig.savefig(output, facecolor="white", pil_kwargs={"optimize": True})
    plt.close(fig)
    with Image.open(output) as image:
        assert image.size == (3200, 2480)
        image.convert("RGB").quantize(colors=256).save(
            output, optimize=language != "en", compress_level=8
        )
    assert output.stat().st_size < 700_000
    print(
        f"{output.name}: 3200×2480, {output.stat().st_size:,} bytes; glyphs and bounds checked"
    )


if __name__ == "__main__":
    warnings.filterwarnings("error", message="Glyph .* missing from font")
    assets = Path(__file__).resolve().parents[1] / "assets"
    for language in TEXT:
        suffix = "" if language == "en" else f".{language}"
        draw(language, assets / f"hy-mt3-benchmark{suffix}.png")
