"""
100-Widget Geospatial & Scientific Bento Catalog for GeoLLM.

Defines 100 unique, domain-agnostic, pre-built scientific widgets across
10 functional families (10 widgets each), complete with iOS/Android-inspired
2D Bento cell sizing (`1x1`, `2x1`, `1x2`, `2x2`, `2x3`, `2x4`, `3x1`, `3x2`, `4x2`)
and verified dataset-kind compatibility tags.

All 13 core GeoLLM widget IDs are preserved seamlessly for full backward compatibility.
"""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional, Tuple

BentoSize = Literal["1x1", "2x1", "1x2", "2x2", "2x3", "2x4", "3x1", "3x2", "4x2"]

VALID_BENTO_SIZES: Tuple[str, ...] = (
    "1x1",
    "2x1",
    "1x2",
    "2x2",
    "2x3",
    "2x4",
    "3x1",
    "3x2",
    "4x2",
)


def parse_bento_size(size: Optional[str]) -> Tuple[int, int]:
    """Parse a Bento size token like '2x3' into `(cell_w, cell_h)` integers."""
    if not size or not isinstance(size, str):
        return 2, 2
    s = size.strip().lower()
    if "x" in s:
        parts = s.split("x", 1)
        try:
            cw = max(1, min(6, int(parts[0])))
            ch = max(1, min(4, int(parts[1])))
            return cw, ch
        except ValueError:
            pass
    return 2, 2


def _entry(
    family: str,
    description: str,
    supported_sizes: List[str],
    default_size: str,
    data_kinds: List[str],
    min_w: int = 120,
    min_h: int = 92,
    preferred_w: int = 320,
    preferred_h: int = 210,
    natural_size_mode: str = "cell",
    aspect_preference: str = "flexible",
    supports_compact: bool = True,
    readability_notes: str = "",
) -> Dict[str, Any]:
    cw, ch = parse_bento_size(default_size)
    return {
        "family": family,
        "description": description,
        "supported_sizes": list(supported_sizes),
        "default_size": default_size,
        "default_cell_w": cw,
        "default_cell_h": ch,
        "data_kinds": list(data_kinds),
        "min_w": min_w,
        "min_h": min_h,
        "preferred_w": preferred_w,
        "preferred_h": preferred_h,
        "natural_size_mode": natural_size_mode,
        "aspect_preference": aspect_preference,
        "supports_compact": supports_compact,
        "readability_notes": readability_notes or description,
    }


WIDGET_CATALOG: Dict[str, Dict[str, Any]] = {
    # =========================================================================
    # 1. Glanceable KPI & Telemetry (10)
    # =========================================================================
    "KpiSparkStrip": _entry(
        "glance",
        "Compact 4-tile telemetry strip with primary, range, resolution, and valid coverage metrics.",
        ["2x1", "2x2", "3x1", "4x2"],
        "2x1",
        ["kpis", "active_stats"],
        min_w=210,
        min_h=105,
        preferred_w=320,
        preferred_h=140,
        natural_size_mode="auto",
        supports_compact=True,
    ),
    "MetricTile": _entry(
        "glance",
        "Focused single-cell 1x1 hero readout of the active layer's primary measurement and unit.",
        ["1x1", "2x1"],
        "1x1",
        ["kpis", "active_stats"],
        min_w=120,
        min_h=92,
        preferred_w=160,
        preferred_h=110,
    ),
    "DeltaBadge": _entry(
        "glance",
        "Net directional change indicator comparing start vs. end values or mean vs. median drift.",
        ["1x1", "2x1", "1x2"],
        "1x1",
        ["kpis", "active_stats", "series", "timeline"],
        min_w=120,
        min_h=92,
        preferred_w=160,
        preferred_h=110,
    ),
    "StatHeroCard": _entry(
        "glance",
        "Prominent headline statistic paired with IQR dispersion pill and sample spread context.",
        ["2x1", "2x2", "3x1"],
        "2x1",
        ["kpis", "active_stats", "distribution"],
        min_w=210,
        min_h=100,
        preferred_w=320,
        preferred_h=160,
    ),
    "DualMetricSplit": _entry(
        "glance",
        "Side-by-side split tile contrasting central tendency against overall spread or secondary class.",
        ["2x1", "2x2"],
        "2x1",
        ["kpis", "active_stats", "classes"],
        min_w=200,
        min_h=96,
        preferred_w=320,
        preferred_h=130,
    ),
    "QuadMetricGrid": _entry(
        "glance",
        "Clean 2x2 Bento matrix of p2, median, p98, and standard deviation (or top 4 class shares).",
        ["2x2", "3x2"],
        "2x2",
        ["kpis", "active_stats", "classes", "distribution"],
        min_w=210,
        min_h=170,
        preferred_w=320,
        preferred_h=215,
    ),
    "MinMaxRangeBar": _entry(
        "glance",
        "Horizontal range span showing min, p2–p98 core band, median pin, and maximum value.",
        ["2x1", "3x1", "2x2"],
        "2x1",
        ["kpis", "active_stats", "distribution"],
        min_w=210,
        min_h=96,
        preferred_w=320,
        preferred_h=115,
    ),
    "ZScoreCallout": _entry(
        "glance",
        "Tail extremity & skewness badge highlighting how strongly peak values deviate from the mean.",
        ["1x1", "2x1", "1x2"],
        "1x1",
        ["kpis", "active_stats", "distribution"],
        min_w=120,
        min_h=92,
        preferred_w=160,
        preferred_h=110,
    ),
    "ConfidencePill": _entry(
        "glance",
        "Dominance & diversity index tile showing top class dominance or entropy balance.",
        ["1x1", "2x1", "1x2"],
        "1x1",
        ["kpis", "active_stats", "classes"],
        min_w=120,
        min_h=92,
        preferred_w=160,
        preferred_h=110,
    ),
    "ResolutionBadge": _entry(
        "glance",
        "Sensor pixel size, grid dimensions, band count, and CRS coordinate tag tile.",
        ["1x1", "2x1"],
        "1x1",
        ["kpis", "active_stats"],
        min_w=120,
        min_h=92,
        preferred_w=160,
        preferred_h=110,
    ),

    # =========================================================================
    # 2. Gauges, Rings & Progress Meters (10)
    # =========================================================================
    "RadialGauge": _entry(
        "gauges",
        "Dial gauge plotting mean/dominant value relative to observed raster bounds.",
        ["1x1", "2x2", "2x1"],
        "2x2",
        ["kpis", "active_stats", "distribution", "classes"],
        min_w=135,
        min_h=105,
        preferred_w=240,
        preferred_h=210,
        aspect_preference="square",
    ),
    "SemiCircleDial": _entry(
        "gauges",
        "180-degree speedometer arc showing where median sits inside the full value span.",
        ["2x1", "2x2", "3x2"],
        "2x2",
        ["kpis", "active_stats", "distribution"],
        min_w=200,
        min_h=110,
        preferred_w=310,
        preferred_h=200,
    ),
    "CoverageRing": _entry(
        "gauges",
        "Clean circular ring meter comparing valid mapped pixels (%) against masked/nodata area.",
        ["1x1", "2x1", "2x2"],
        "1x1",
        ["kpis", "active_stats"],
        min_w=125,
        min_h=96,
        preferred_w=160,
        preferred_h=120,
        aspect_preference="square",
    ),
    "BulletMeter": _entry(
        "gauges",
        "Linear quantitative bullet chart displaying IQR band, median marker, and p98 target.",
        ["2x1", "3x1", "2x2"],
        "2x1",
        ["kpis", "active_stats", "distribution"],
        min_w=210,
        min_h=96,
        preferred_w=320,
        preferred_h=120,
    ),
    "LiquidFillGauge": _entry(
        "gauges",
        "Framed level meter indicating dominant class saturation or percentile fill height.",
        ["1x1", "1x2", "2x2"],
        "1x2",
        ["kpis", "active_stats", "classes", "sankey"],
        min_w=125,
        min_h=155,
        preferred_w=160,
        preferred_h=210,
    ),
    "SegmentedMeter": _entry(
        "gauges",
        "Segmented proportional LED strip visualizing top categories or quartile density.",
        ["2x1", "3x1"],
        "2x1",
        ["classes", "ranked", "kpis", "active_stats"],
        min_w=210,
        min_h=92,
        preferred_w=320,
        preferred_h=105,
    ),
    "ThresholdGauge": _entry(
        "gauges",
        "High-value tail meter showing share of mapped area exceeding the median/upper quartile.",
        ["1x1", "2x1", "2x2"],
        "2x1",
        ["distribution", "combo", "active_stats"],
        min_w=135,
        min_h=96,
        preferred_w=280,
        preferred_h=150,
    ),
    "VerticalThermometer": _entry(
        "gauges",
        "Vertical graduated scale built for narrow 1x2 Bento slots showing p2, median, mean, and p98.",
        ["1x2", "1x1", "2x2"],
        "1x2",
        ["kpis", "active_stats", "distribution"],
        min_w=120,
        min_h=155,
        preferred_w=160,
        preferred_h=220,
    ),
    "ConcentricRings": _entry(
        "gauges",
        "Multi-ring concentric radial tracks comparing top 3–4 categories or valid/quartile ratios.",
        ["2x2", "2x3"],
        "2x2",
        ["classes", "ranked", "layers", "kpis"],
        min_w=190,
        min_h=175,
        preferred_w=280,
        preferred_h=240,
        aspect_preference="square",
    ),
    "HealthScoreArc": _entry(
        "gauges",
        "Persistence / valid quality arc gauge surfacing persistence % or spatial valid coverage.",
        ["1x1", "2x1", "2x2"],
        "1x1",
        ["kpis", "active_stats", "sankey"],
        min_w=125,
        min_h=96,
        preferred_w=165,
        preferred_h=120,
    ),

    # =========================================================================
    # 3. Distributions & Density (10)
    # =========================================================================
    "DistributionPlot": _entry(
        "distributions",
        "Histogram + Gaussian KDE probability density curve across the full value range.",
        ["2x2", "2x3", "3x2", "4x2"],
        "2x2",
        ["distribution", "classes"],
        min_w=210,
        min_h=155,
        preferred_w=340,
        preferred_h=240,
        supports_compact=False,
    ),
    "DensityAreaCurve": _entry(
        "distributions",
        "Smooth shaded kernel density curve emphasizing modes and tail weight.",
        ["2x2", "2x1", "3x2", "4x2"],
        "2x2",
        ["distribution"],
        min_w=200,
        min_h=105,
        preferred_w=340,
        preferred_h=210,
    ),
    "CumulativeCdfCurve": _entry(
        "distributions",
        "Cumulative exceedance curve showing % of pixels at or below each value threshold.",
        ["2x2", "2x3", "3x2", "4x2"],
        "2x2",
        ["distribution", "combo"],
        min_w=210,
        min_h=155,
        preferred_w=340,
        preferred_h=220,
        supports_compact=False,
    ),
    "StepHistogram": _entry(
        "distributions",
        "Step-line frequency envelope emphasizing sharp bin transitions without heavy fills.",
        ["2x2", "3x2", "2x1"],
        "2x2",
        ["distribution"],
        min_w=200,
        min_h=105,
        preferred_w=320,
        preferred_h=210,
    ),
    "TailRiskHistogram": _entry(
        "distributions",
        "Histogram spotlighting extreme upper/lower tail bins (>p90) in contrast color.",
        ["2x2", "2x3", "3x2"],
        "2x2",
        ["distribution"],
        min_w=210,
        min_h=155,
        preferred_w=330,
        preferred_h=220,
        supports_compact=False,
    ),
    "PercentileLadder": _entry(
        "distributions",
        "Vertical ladder of deciles/percentiles (p2, p25, p50, p75, p98) with exact values.",
        ["2x2", "2x3", "1x2"],
        "2x2",
        ["distribution", "active_stats"],
        min_w=175,
        min_h=160,
        preferred_w=240,
        preferred_h=225,
    ),
    "SymmetricViolin": _entry(
        "distributions",
        "Mirrored density silhouette visualizing bimodal peaks and symmetry around median.",
        ["2x2", "2x3", "3x2"],
        "2x2",
        ["distribution"],
        min_w=185,
        min_h=160,
        preferred_w=310,
        preferred_h=220,
    ),
    "EmpiricalQuantilePlot": _entry(
        "distributions",
        "Sorted percentile staircase mapping quantile rank (0–100%) to physical measurement.",
        ["2x2", "3x2", "2x3"],
        "2x2",
        ["distribution", "combo"],
        min_w=210,
        min_h=155,
        preferred_w=340,
        preferred_h=220,
    ),
    "LogScaleHistogram": _entry(
        "distributions",
        "Frequency histogram rendered with emphasized minor-bin visibility for heavy-tailed rasters.",
        ["2x2", "3x2", "2x3"],
        "2x2",
        ["distribution"],
        min_w=210,
        min_h=155,
        preferred_w=340,
        preferred_h=220,
        supports_compact=False,
    ),
    "SkewnessBellCompare": _entry(
        "distributions",
        "Observed KDE curve overlaid with a symmetric Gaussian reference to reveal skewness.",
        ["2x2", "2x3", "3x2"],
        "2x2",
        ["distribution"],
        min_w=210,
        min_h=155,
        preferred_w=340,
        preferred_h=220,
    ),

    # =========================================================================
    # 4. Categorical Composition & Part-to-Whole (10)
    # =========================================================================
    "DonutBreakdown": _entry(
        "composition",
        "Proportional ring chart showing class area percentages with adaptive horizontal/vertical legend.",
        ["2x2", "2x3", "3x2", "2x1"],
        "2x2",
        ["classes", "ranked"],
        min_w=200,
        min_h=150,
        preferred_w=310,
        preferred_h=225,
        aspect_preference="square",
    ),
    "StackedShareBar": _entry(
        "composition",
        "Single horizontal 100% stacked proportion ribbon with crisp color key.",
        ["2x1", "3x1", "2x2"],
        "2x1",
        ["classes", "ranked"],
        min_w=200,
        min_h=92,
        preferred_w=320,
        preferred_h=110,
    ),
    "WaffleUnitGrid": _entry(
        "composition",
        "10x10 unit square mosaic (each block = 1% area) for intuitive part-to-whole inspection.",
        ["2x2", "1x2", "2x3"],
        "2x2",
        ["classes", "ranked"],
        min_w=155,
        min_h=160,
        preferred_w=280,
        preferred_h=220,
        aspect_preference="square",
    ),
    "TreemapMosaic": _entry(
        "composition",
        "Proportional rectangular mosaic sizing every land class or top bin by % coverage.",
        ["2x2", "2x3", "3x2", "4x2"],
        "2x2",
        ["classes", "ranked"],
        min_w=200,
        min_h=150,
        preferred_w=340,
        preferred_h=220,
    ),
    "SunburstHierarchy": _entry(
        "composition",
        "Two-ring hierarchical sunburst splitting major classes and top share contributors.",
        ["2x2", "2x3"],
        "2x2",
        ["classes", "ranked"],
        min_w=200,
        min_h=170,
        preferred_w=300,
        preferred_h=240,
        aspect_preference="square",
        supports_compact=False,
    ),
    "NightingaleRose": _entry(
        "composition",
        "Radial area sector chart scaling sector radius smoothly by class % share.",
        ["2x2", "2x3"],
        "2x2",
        ["classes", "ranked", "polar"],
        min_w=200,
        min_h=170,
        preferred_w=300,
        preferred_h=235,
        aspect_preference="square",
    ),
    "DominantClassCard": _entry(
        "composition",
        "Compact tile highlighting the leading class share alongside runner-up comparison.",
        ["1x1", "2x1", "1x2"],
        "1x1",
        ["classes", "ranked"],
        min_w=120,
        min_h=92,
        preferred_w=160,
        preferred_h=115,
    ),
    "BinarySplitBar": _entry(
        "composition",
        "Tug-of-war split bar pitting the dominant class (%) against all other classes combined.",
        ["2x1", "3x1"],
        "2x1",
        ["classes", "ranked"],
        min_w=200,
        min_h=92,
        preferred_w=320,
        preferred_h=105,
    ),
    "ProportionalBubbles": _entry(
        "composition",
        "Packed proportional circles sizing each class or top value band by area share.",
        ["2x2", "3x2", "2x3"],
        "2x2",
        ["classes", "ranked"],
        min_w=200,
        min_h=160,
        preferred_w=320,
        preferred_h=220,
    ),
    "PictorialShareBar": _entry(
        "composition",
        "Dotted matrix progress bars comparing each category's percentage share.",
        ["2x2", "2x3", "1x2"],
        "2x2",
        ["classes", "ranked"],
        min_w=155,
        min_h=150,
        preferred_w=310,
        preferred_h=215,
    ),

    # =========================================================================
    # 5. Rankings, Comparisons & Paretos (10)
    # =========================================================================
    "RankedBarChart": _entry(
        "rankings",
        "Horizontal sorted bars comparing top classes, layers, or value intervals.",
        ["2x2", "2x3", "3x2", "4x2"],
        "2x2",
        ["ranked", "classes", "layers"],
        min_w=200,
        min_h=145,
        preferred_w=320,
        preferred_h=215,
    ),
    "LollipopRankPlot": _entry(
        "rankings",
        "Clean stem-and-dot ranked plot maximizing data-to-ink clarity for ordered items.",
        ["2x2", "2x3", "3x2"],
        "2x2",
        ["ranked", "classes", "layers"],
        min_w=200,
        min_h=150,
        preferred_w=320,
        preferred_h=215,
    ),
    "HorizontalDotPlot": _entry(
        "rankings",
        "Cleveland dot comparison along a shared baseline scale for crisp numeric ranking.",
        ["2x2", "3x2", "2x1"],
        "2x2",
        ["ranked", "classes", "layers"],
        min_w=200,
        min_h=115,
        preferred_w=320,
        preferred_h=200,
    ),
    "ParetoCumulativeBar": _entry(
        "rankings",
        "80/20 Pareto bar + cumulative line chart identifying vital dominant classes or bins.",
        ["2x2", "2x3", "3x2", "4x2"],
        "3x2",
        ["combo", "ranked"],
        min_w=220,
        min_h=155,
        preferred_w=420,
        preferred_h=220,
        supports_compact=False,
    ),
    "DivergingDeltaBar": _entry(
        "rankings",
        "Zero-centered +/- diverging bars showing positive gains vs. negative losses.",
        ["2x2", "3x2", "2x3"],
        "2x2",
        ["ranked", "combo", "series"],
        min_w=210,
        min_h=155,
        preferred_w=340,
        preferred_h=215,
    ),
    "TopBottomSpotlight": _entry(
        "rankings",
        "Concise spotlight contrasting the #1 highest and lowest ranked items side by side.",
        ["2x1", "1x2", "2x2"],
        "2x1",
        ["ranked", "classes", "layers"],
        min_w=160,
        min_h=96,
        preferred_w=310,
        preferred_h=115,
    ),
    "SlopeComparisonChart": _entry(
        "rankings",
        "Start-to-end slopegraph connecting early vs. late epoch rankings or bar vs. line shares.",
        ["2x2", "1x2", "2x3"],
        "2x2",
        ["sankey", "series", "timeline"],
        min_w=165,
        min_h=160,
        preferred_w=300,
        preferred_h=220,
    ),
    "DumbbellRangePlot": _entry(
        "rankings",
        "Horizontal dumbbell plot linking p25–p75 IQR or min–max extremes per group.",
        ["2x2", "2x3", "3x2"],
        "2x2",
        ["boxplot", "quadrant"],
        min_w=210,
        min_h=155,
        preferred_w=340,
        preferred_h=215,
    ),
    "LeaderboardTable": _entry(
        "rankings",
        "Compact tabular ranking with inline mini share bars and exact values.",
        ["2x2", "2x3", "3x2", "1x2"],
        "2x2",
        ["ranked", "classes", "layers"],
        min_w=185,
        min_h=145,
        preferred_w=320,
        preferred_h=215,
    ),
    "LayerCoverageStack": _entry(
        "rankings",
        "Workspace sibling coverage bars highlighting valid data completeness across task rasters.",
        ["2x2", "2x1", "3x2"],
        "2x2",
        ["layers", "ranked"],
        min_w=200,
        min_h=115,
        preferred_w=320,
        preferred_h=200,
    ),

    # =========================================================================
    # 6. Temporal, Trends & Playback (10)
    # =========================================================================
    "TimeSeriesPlot": _entry(
        "temporal",
        "Continuous trajectory line + shaded area and linear trendline.",
        ["2x2", "3x2", "4x2", "2x3"],
        "3x2",
        ["series", "timeline"],
        min_w=220,
        min_h=155,
        preferred_w=460,
        preferred_h=220,
        aspect_preference="wide",
        supports_compact=False,
    ),
    "TemporalAnimationPlayer": _entry(
        "temporal",
        "Interactive Play/Pause/Scrub timeline synchronized live with 3D globe overlays.",
        ["3x2", "4x2", "2x3", "2x2"],
        "3x2",
        ["timeline"],
        min_w=240,
        min_h=165,
        preferred_w=520,
        preferred_h=220,
        aspect_preference="wide",
        supports_compact=False,
    ),
    "SparklineTrendTile": _entry(
        "temporal",
        "Minimalist 1x1 or 2x1 micro-trend sparkline with latest readout and net change.",
        ["1x1", "2x1"],
        "2x1",
        ["series", "timeline"],
        min_w=125,
        min_h=92,
        preferred_w=260,
        preferred_h=105,
    ),
    "AreaBaselineTrend": _entry(
        "temporal",
        "Gradient area chart split cleanly above/below the sequence mean baseline.",
        ["2x2", "3x2", "4x2"],
        "3x2",
        ["series", "timeline"],
        min_w=210,
        min_h=150,
        preferred_w=420,
        preferred_h=215,
        aspect_preference="wide",
    ),
    "PeriodDeltaWaterfall": _entry(
        "temporal",
        "Step-by-step waterfall showing cumulative positive and negative changes across epochs.",
        ["2x2", "3x2", "4x2", "2x3"],
        "3x2",
        ["series", "timeline", "combo"],
        min_w=220,
        min_h=160,
        preferred_w=440,
        preferred_h=220,
        aspect_preference="wide",
        supports_compact=False,
    ),
    "VelocityChangeBars": _entry(
        "temporal",
        "Period-to-period rate-of-change bars spotlighting acceleration or decline intervals.",
        ["2x2", "3x2", "2x3"],
        "2x2",
        ["series", "timeline", "combo"],
        min_w=210,
        min_h=150,
        preferred_w=340,
        preferred_h=215,
    ),
    "StepTrajectoryLine": _entry(
        "temporal",
        "Discrete stepped trajectory emphasizing exact regime shifts across steps.",
        ["2x2", "3x2", "4x2"],
        "2x2",
        ["series", "timeline"],
        min_w=210,
        min_h=150,
        preferred_w=360,
        preferred_h=210,
    ),
    "EpochCompareCards": _entry(
        "temporal",
        "First-epoch vs. last-epoch comparison readout with percentage change pill.",
        ["2x1", "1x2", "2x2"],
        "2x1",
        ["timeline", "series", "sankey"],
        min_w=175,
        min_h=96,
        preferred_w=310,
        preferred_h=120,
    ),
    "RollingAverageBand": _entry(
        "temporal",
        "Raw observations plotted alongside a smoothed 3-step rolling average curve.",
        ["2x2", "3x2", "4x2"],
        "3x2",
        ["series", "timeline"],
        min_w=220,
        min_h=155,
        preferred_w=420,
        preferred_h=215,
    ),
    "PeakTroughTimeline": _entry(
        "temporal",
        "Trend chart annotating global maximum peak and minimum trough markers along the series.",
        ["2x2", "3x2", "4x2"],
        "2x2",
        ["series", "timeline"],
        min_w=210,
        min_h=155,
        preferred_w=380,
        preferred_h=215,
    ),

    # =========================================================================
    # 7. Relationships, Regression & Matrices (10)
    # =========================================================================
    "ScatterRegression": _entry(
        "relationships",
        "Bivariate cross-layer scatter cloud with OLS linear fit line and R² / Pearson r readout.",
        ["2x2", "2x3", "3x2", "4x2"],
        "2x2",
        ["scatter"],
        min_w=210,
        min_h=160,
        preferred_w=340,
        preferred_h=230,
        aspect_preference="square",
        supports_compact=False,
    ),
    "HeatmapMatrix": _entry(
        "relationships",
        "2D Pearson correlation or class transition matrix heatmap with diverging/sequential scale.",
        ["2x2", "2x3", "3x2", "4x2"],
        "2x2",
        ["matrix"],
        min_w=210,
        min_h=160,
        preferred_w=340,
        preferred_h=230,
        aspect_preference="square",
        supports_compact=False,
    ),
    "ComboBarLine": _entry(
        "relationships",
        "Dual-axis bars paired with cumulative/trend line overlay.",
        ["2x2", "3x2", "4x2", "2x3"],
        "3x2",
        ["combo", "series"],
        min_w=220,
        min_h=160,
        preferred_w=420,
        preferred_h=220,
        aspect_preference="wide",
        supports_compact=False,
    ),
    "ResidualErrorPlot": _entry(
        "relationships",
        "Residuals vs. X-values around zero baseline to spot non-linear cross-layer departures.",
        ["2x2", "3x2", "2x3"],
        "2x2",
        ["scatter"],
        min_w=210,
        min_h=155,
        preferred_w=340,
        preferred_h=220,
        supports_compact=False,
    ),
    "DensityHexScatter": _entry(
        "relationships",
        "Coarse-binned spatial co-occurrence density grid summarizing dense scatter clouds cleanly.",
        ["2x2", "2x3", "3x2"],
        "2x2",
        ["scatter"],
        min_w=210,
        min_h=160,
        preferred_w=320,
        preferred_h=230,
        aspect_preference="square",
        supports_compact=False,
    ),
    "CorrelationBubbleGrid": _entry(
        "relationships",
        "Symmetric bubble matrix encoding correlation strength by circle radius and hue.",
        ["2x2", "2x3", "3x2"],
        "2x2",
        ["matrix"],
        min_w=210,
        min_h=160,
        preferred_w=320,
        preferred_h=230,
        aspect_preference="square",
        supports_compact=False,
    ),
    "CrossTabMatrix": _entry(
        "relationships",
        "Structured labeled numeric contingency grid showing exact matrix cell percentages/r values.",
        ["2x2", "3x2", "2x3"],
        "2x2",
        ["matrix"],
        min_w=210,
        min_h=155,
        preferred_w=340,
        preferred_h=220,
    ),
    "BivariateQuadrantPlot": _entry(
        "relationships",
        "Scatter cloud divided at both X and Y medians into 4 co-varying spatial quadrants.",
        ["2x2", "2x3", "3x2"],
        "2x2",
        ["scatter"],
        min_w=210,
        min_h=160,
        preferred_w=330,
        preferred_h=225,
        aspect_preference="square",
    ),
    "RegressionStatsCard": _entry(
        "relationships",
        "Compact summary tile reporting R², Pearson r, regression equation, and sample count.",
        ["1x1", "2x1", "1x2"],
        "2x1",
        ["scatter"],
        min_w=135,
        min_h=92,
        preferred_w=260,
        preferred_h=110,
    ),
    "PairwiseR2Bars": _entry(
        "relationships",
        "Ranked horizontal bars of strongest inter-layer or class-pair strengths extracted from matrix.",
        ["2x2", "2x1", "3x2"],
        "2x2",
        ["matrix"],
        min_w=200,
        min_h=115,
        preferred_w=320,
        preferred_h=200,
    ),

    # =========================================================================
    # 8. Spread, Quartiles & Outliers (10)
    # =========================================================================
    "BoxViolinPlot": _entry(
        "spread",
        "5-number whisker boxplot (p5, q25, median, q75, p95) with diamond mean markers.",
        ["2x2", "2x3", "3x2", "4x2"],
        "2x2",
        ["boxplot", "quadrant"],
        min_w=210,
        min_h=160,
        preferred_w=340,
        preferred_h=225,
        supports_compact=False,
    ),
    "HorizontalBoxPlot": _entry(
        "spread",
        "Horizontal quartile boxes allowing long zonal class labels without wrapping.",
        ["2x2", "3x2", "2x3"],
        "2x2",
        ["boxplot", "quadrant"],
        min_w=210,
        min_h=155,
        preferred_w=360,
        preferred_h=215,
        supports_compact=False,
    ),
    "IqrWhiskerStrip": _entry(
        "spread",
        "Minimalist vertical/horizontal stem strip comparing interquartile spread per zone or quadrant.",
        ["2x2", "2x1", "1x2"],
        "2x2",
        ["boxplot", "quadrant", "distribution"],
        min_w=160,
        min_h=110,
        preferred_w=300,
        preferred_h=185,
    ),
    "MeanStdErrorBars": _entry(
        "spread",
        "Mean value markers with +/- half-IQR uncertainty error bars across zones.",
        ["2x2", "3x2", "2x3"],
        "2x2",
        ["boxplot", "quadrant"],
        min_w=210,
        min_h=155,
        preferred_w=330,
        preferred_h=215,
    ),
    "QuadrantCompareGrid": _entry(
        "spread",
        "2x2 spatial mini-cards comparing NW, NE, SW, and SE medians and spreads geographically.",
        ["2x2", "2x3", "3x2"],
        "2x2",
        ["quadrant", "boxplot"],
        min_w=195,
        min_h=165,
        preferred_w=300,
        preferred_h=220,
    ),
    "OutlierFencePlot": _entry(
        "spread",
        "Highlights Tukey upper/lower tail range (p5–p25 and p75–p95) relative to core IQR.",
        ["2x2", "2x3", "3x2"],
        "2x2",
        ["boxplot", "quadrant", "distribution"],
        min_w=210,
        min_h=155,
        preferred_w=330,
        preferred_h=215,
    ),
    "MedianMeanGapCard": _entry(
        "spread",
        "Compact asymmetry gauge comparing median vs. mean divergence to reveal tail pull.",
        ["1x1", "2x1", "1x2"],
        "1x1",
        ["active_stats", "distribution", "kpis"],
        min_w=125,
        min_h=92,
        preferred_w=165,
        preferred_h=115,
    ),
    "DispersionRadar": _entry(
        "spread",
        "Multi-axis radar polygon comparing medians and p95 extremes across zones or sectors.",
        ["2x2", "2x3"],
        "2x2",
        ["quadrant", "boxplot", "polar"],
        min_w=200,
        min_h=170,
        preferred_w=300,
        preferred_h=235,
        aspect_preference="square",
    ),
    "BandSpreadRibbon": _entry(
        "spread",
        "Percentile ribbon chart tracking p25–p75 core band and median line across groups or bins.",
        ["2x2", "3x2", "4x2"],
        "3x2",
        ["boxplot", "quadrant", "combo"],
        min_w=220,
        min_h=155,
        preferred_w=400,
        preferred_h=215,
    ),
    "QuartileSummaryTable": _entry(
        "spread",
        "Clean tabular breakdown of p5, Q1, Median, Mean, Q3, and p95 per group or active file.",
        ["2x2", "3x2", "2x3"],
        "2x2",
        ["boxplot", "quadrant", "distribution"],
        min_w=210,
        min_h=150,
        preferred_w=340,
        preferred_h=210,
    ),

    # =========================================================================
    # 9. Flows, Transitions & Directional (10)
    # =========================================================================
    "SankeyFlow": _entry(
        "flows",
        "Multi-class transition ribbon flow diagram comparing start vs. end state allocations.",
        ["2x2", "2x3", "3x2", "4x2"],
        "3x2",
        ["sankey"],
        min_w=230,
        min_h=165,
        preferred_w=440,
        preferred_h=230,
        aspect_preference="wide",
        supports_compact=False,
    ),
    "PolarRose": _entry(
        "flows",
        "8-sector directional radar/rose diagram of terrain gradient or boundary orientation.",
        ["2x2", "2x3"],
        "2x2",
        ["polar"],
        min_w=200,
        min_h=160,
        preferred_w=300,
        preferred_h=230,
        aspect_preference="square",
    ),
    "PersistenceGauge": _entry(
        "flows",
        "Single-tile stability gauge showing unchanged persistence % vs. transitioned area.",
        ["1x1", "2x1", "1x2"],
        "1x1",
        ["sankey"],
        min_w=125,
        min_h=92,
        preferred_w=165,
        preferred_h=115,
    ),
    "GainLossMirrorBar": _entry(
        "flows",
        "Back-to-back horizontal bars showing outgoing class loss vs. incoming class gain.",
        ["2x2", "2x3", "3x2"],
        "2x2",
        ["sankey"],
        min_w=210,
        min_h=155,
        preferred_w=340,
        preferred_h=215,
    ),
    "ChordTransitionRing": _entry(
        "flows",
        "Circular transition flow summary highlighting dominant cross-class conversion arcs.",
        ["2x2", "2x3"],
        "2x2",
        ["sankey"],
        min_w=205,
        min_h=170,
        preferred_w=300,
        preferred_h=230,
        aspect_preference="square",
    ),
    "CompassAspectDial": _entry(
        "flows",
        "Clean SVG 8-point compass dial spotlighting the dominant compass vector and strength %.",
        ["1x1", "2x2", "1x2"],
        "1x1",
        ["polar"],
        min_w=125,
        min_h=96,
        preferred_w=170,
        preferred_h=145,
        aspect_preference="square",
    ),
    "CardinalVectorBars": _entry(
        "flows",
        "Flat 8-direction compass bar comparison (N, NE, E, SE, S, SW, W, NW) sorted clockwise.",
        ["2x2", "2x1", "3x2"],
        "2x2",
        ["polar"],
        min_w=200,
        min_h=115,
        preferred_w=320,
        preferred_h=200,
    ),
    "TransitionMatrixMini": _entry(
        "flows",
        "Compact class-to-class conversion grid derived directly from active transition links.",
        ["2x2", "2x3", "3x2"],
        "2x2",
        ["sankey", "matrix"],
        min_w=200,
        min_h=155,
        preferred_w=310,
        preferred_h=215,
    ),
    "NetFluxWaterfall": _entry(
        "flows",
        "Ranked net gain/loss bar chart per category after subtracting persistent core.",
        ["2x2", "3x2", "2x3"],
        "2x2",
        ["sankey"],
        min_w=210,
        min_h=155,
        preferred_w=340,
        preferred_h=215,
    ),
    "StabilityIndexTile": _entry(
        "flows",
        "Compact readout listing total area converted, top source→target shift, and persistence.",
        ["2x1", "1x2", "1x1"],
        "2x1",
        ["sankey"],
        min_w=135,
        min_h=92,
        preferred_w=300,
        preferred_h=110,
    ),

    # =========================================================================
    # 10. Geospatial Profiles, Telemetry & Interactive Tools (10)
    # =========================================================================
    "ToolWorkbench": _entry(
        "geospatial",
        "Interactive Docker scientific micro-kernel workbench with live controls, metrics, chart, table, and 3D globe overlay.",
        ["2x2", "2x3", "2x4", "3x2", "4x2"],
        "2x3",
        ["tool"],
        min_w=220,
        min_h=160,
        preferred_w=340,
        preferred_h=300,
        natural_size_mode="auto",
        supports_compact=True,
    ),
    "ElevationTransectArea": _entry(
        "geospatial",
        "Terrain-style West→East longitudinal profile with gradient fill and min/peak callouts.",
        ["2x2", "3x2", "4x2", "2x3"],
        "3x2",
        ["series"],
        min_w=210,
        min_h=150,
        preferred_w=420,
        preferred_h=215,
        aspect_preference="wide",
    ),
    "HypsometricCurve": _entry(
        "geospatial",
        "Normalized proportion-of-area above threshold curve (hypsometric integral view).",
        ["2x2", "2x3", "3x2"],
        "2x2",
        ["distribution", "combo"],
        min_w=210,
        min_h=155,
        preferred_w=320,
        preferred_h=220,
        aspect_preference="square",
    ),
    "SpatialBoundsCard": _entry(
        "geospatial",
        "WGS84 geographic bounding box wireframe showing N/S/E/W extents, center lat/lon, and CRS.",
        ["1x1", "2x1", "1x2"],
        "2x1",
        ["kpis", "active_stats"],
        min_w=135,
        min_h=92,
        preferred_w=260,
        preferred_h=110,
    ),
    "QuadrantHeatmap2x2": _entry(
        "geospatial",
        "Geographic 2x2 NW/NE/SW/SE tile heatmap color-coded by quadrant median measurement.",
        ["1x1", "2x2", "1x2"],
        "2x2",
        ["quadrant", "boxplot"],
        min_w=135,
        min_h=105,
        preferred_w=240,
        preferred_h=210,
        aspect_preference="square",
    ),
    "MultiLayerCatalogCard": _entry(
        "geospatial",
        "Compact workspace raster inventory listing layer completeness and active selection.",
        ["2x2", "2x3", "1x2", "2x1"],
        "2x2",
        ["layers", "ranked"],
        min_w=175,
        min_h=115,
        preferred_w=320,
        preferred_h=205,
    ),
    "NoDataMaskTile": _entry(
        "geospatial",
        "Compact tile breaking down Valid Signal % vs. Masked/NoData % for data quality QA.",
        ["1x1", "2x1"],
        "1x1",
        ["kpis", "active_stats"],
        min_w=120,
        min_h=92,
        preferred_w=160,
        preferred_h=110,
    ),
    "PixelFootprintCard": _entry(
        "geospatial",
        "Spatial grid telemetry card showing pixel ground sampling distance (m), pixel count, and footprint area.",
        ["1x1", "2x1", "1x2"],
        "1x1",
        ["kpis", "active_stats"],
        min_w=120,
        min_h=92,
        preferred_w=165,
        preferred_h=110,
    ),
    "ThresholdSplitPreview": _entry(
        "geospatial",
        "Visual median-split cutoff histogram showing % of pixels below vs. above the active median.",
        ["2x2", "2x1", "3x2"],
        "2x2",
        ["distribution", "combo"],
        min_w=200,
        min_h=115,
        preferred_w=320,
        preferred_h=200,
    ),
    "ScientificTakeawayCard": _entry(
        "geospatial",
        "Concise plain-English scientific interpretation card grounded directly in the active file's stats.",
        ["2x1", "2x2", "3x1", "3x2"],
        "2x1",
        ["kpis", "active_stats", "distribution", "classes"],
        min_w=200,
        min_h=96,
        preferred_w=360,
        preferred_h=125,
    ),
}


def get_compatible_widgets_for_kind(data_kind: str) -> List[str]:
    """Return ordered unique widget IDs in `WIDGET_CATALOG` supporting `data_kind`."""
    return [
        wid
        for wid, spec in WIDGET_CATALOG.items()
        if data_kind in (spec.get("data_kinds") or [])
    ]


def get_compatible_widgets_for_kinds(data_kinds: List[str]) -> List[str]:
    """Return ordered unique widget IDs matching ANY of `data_kinds`."""
    seen: set[str] = set()
    out: List[str] = []
    for dk in data_kinds:
        for wid in get_compatible_widgets_for_kind(dk):
            if wid not in seen:
                seen.add(wid)
                out.append(wid)
    return out


def default_size_for_widget(widget_type: str, side: str, span: int = 6) -> Tuple[str, int, int]:
    """
    Map a widget type + side + legacy span onto a valid `(size_str, cell_w, cell_h)` Bento tuple.
    Ensures left/right (`max cols=2`) and bottom (`max rows=2`) always receive valid dimensions.
    """
    spec = WIDGET_CATALOG.get(widget_type) or {}
    supported = list(spec.get("supported_sizes") or ["2x2"])
    default_sz = str(spec.get("default_size") or supported[0])
    cw, ch = parse_bento_size(default_sz)

    if side == "bottom":
        max_w, max_h = 4, 2
        if span >= 8 and "4x2" in supported:
            return "4x2", 4, 2
        if span >= 5 and "3x2" in supported:
            return "3x2", 3, 2
        if span <= 3 and "1x2" in supported:
            return "1x2", 1, 2
        if cw <= max_w and ch <= max_h:
            return default_sz, cw, ch
        for cand in supported:
            w2, h2 = parse_bento_size(cand)
            if w2 <= max_w and h2 <= max_h:
                return cand, w2, h2
        return "2x2", 2, 2
    else:
        max_w, max_h = 2, 4
        if widget_type == "ToolWorkbench" and "2x3" in supported:
            return "2x3", 2, 3
        if span >= 8 and "2x3" in supported:
            return "2x3", 2, 3
        if span <= 3 and "2x1" in supported:
            return "2x1", 2, 1
        if span <= 2 and "1x1" in supported:
            return "1x1", 1, 1
        if cw <= max_w and ch <= max_h:
            return default_sz, cw, ch
        for cand in supported:
            w2, h2 = parse_bento_size(cand)
            if w2 <= max_w and h2 <= max_h:
                return cand, w2, h2
        return "2x2", 2, 2


def select_planner_shortlist(
    manifest: List[Dict[str, Any]],
    seed: int = 0,
    limit: int = 36,
) -> List[Dict[str, Any]]:
    """
    Filter the 100-widget catalog down to a rich, non-redundant shortlist whose
    widget types actually match datasets present in `manifest`. Rotates candidates
    across `seed` on Regenerate so the LLM explores diverse widget families & Bento sizes.
    """
    manifest_types: set[str] = set()
    for m in manifest or []:
        for wt in (m.get("compatibleWidgets") or []):
            manifest_types.add(wt)
    manifest_types.add("ToolWorkbench")

    eligible = [
        (wid, spec)
        for wid, spec in WIDGET_CATALOG.items()
        if wid in manifest_types
    ]
    if not eligible:
        eligible = list(WIDGET_CATALOG.items())

    # Bucket by visual size tier so shortlist always includes micro/strip + square + hero widgets + ToolWorkbench
    by_family: Dict[str, List[str]] = {}
    for wid, spec in eligible:
        by_family.setdefault(spec["family"], []).append(wid)

    chosen: List[str] = ["ToolWorkbench"] if "ToolWorkbench" in manifest_types else []
    chosen_set = set(chosen)

    # Round-robin across families with seed rotation for genuine visual variety per generation
    family_names = sorted(by_family.keys())
    max_depth = max((len(v) for v in by_family.values()), default=0)
    for depth in range(max_depth):
        for fam_idx, fam in enumerate(family_names):
            pool = by_family[fam]
            if not pool:
                continue
            rot = (depth + seed + fam_idx) % len(pool)
            wid = pool[rot]
            if wid not in chosen_set:
                chosen.append(wid)
                chosen_set.add(wid)
            if len(chosen) >= limit:
                break
        if len(chosen) >= limit:
            break

    return [
        {
            "widget_type": wid,
            "family": WIDGET_CATALOG[wid]["family"],
            "supported_sizes": WIDGET_CATALOG[wid]["supported_sizes"],
            "default_size": WIDGET_CATALOG[wid]["default_size"],
            "description": WIDGET_CATALOG[wid]["description"],
        }
        for wid in chosen
    ]
