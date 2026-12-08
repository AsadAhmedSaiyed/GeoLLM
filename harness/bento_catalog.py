"""
100-Widget Geospatial Scientific Bento Catalog (Dual-Mode `bento_2d`).

Declarative, zero-hardcoding registry of 100 unique scientific widgets organized
across 10 families x 10 widgets. Each entry specifies supported iOS/Android-style
cell sizes, minimum readable pixel dimensions, aspect preference, and abstract
`data_kinds` so any workspace's DatasetManifest dynamically selects compatible
widgets without task-specific rules.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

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

SIZE_TO_CELLS: Dict[str, Tuple[int, int]] = {
    "1x1": (1, 1),
    "2x1": (2, 1),
    "1x2": (1, 2),
    "2x2": (2, 2),
    "2x3": (2, 3),
    "2x4": (2, 4),
    "3x1": (3, 1),
    "3x2": (3, 2),
    "4x2": (4, 2),
}

FAMILY_NAMES: Tuple[str, ...] = (
    "glance",
    "gauges",
    "distributions",
    "composition",
    "rankings",
    "temporal",
    "relationships",
    "spread",
    "flows",
    "geospatial",
)


def parse_size(size_str: Optional[str]) -> Optional[Tuple[int, int]]:
    """Parse `<cols>x<rows>` against VALID_BENTO_SIZES."""
    if not isinstance(size_str, str):
        return None
    norm = size_str.strip().lower()
    return SIZE_TO_CELLS.get(norm)


def _spec(
    widget_id: str,
    family: str,
    label: str,
    description: str,
    data_kinds: Tuple[str, ...],
    supported_sizes: Tuple[str, ...],
    default_size: str,
    min_w: int,
    min_h: int,
    aspect_preference: str = "flexible",
) -> Tuple[str, Dict[str, Any]]:
    # Keep 1-row widgets consistent with 1-row grid cell heights (zero contradictions)
    effective_min_h = min(int(min_h), 100) if any(s.endswith("x1") for s in supported_sizes) else int(min_h)
    return (
        widget_id,
        {
            "id": widget_id,
            "family": family,
            "label": label,
            "description": description,
            "data_kinds": list(data_kinds),
            "supported_sizes": list(supported_sizes),
            "default_size": default_size,
            "min_w": int(min_w),
            "min_h": effective_min_h,
            "aspect_preference": aspect_preference,
        },
    )


_ALL_SPECS: List[Tuple[str, Dict[str, Any]]] = [
    # ── Family 1: Glance & KPIs (10) ───────────────────────────────────────────
    _spec(
        "KpiSparkStrip", "glance", "KPI Spark Strip",
        "Compact 2x2 grid of live summary statistics (mean, range, resolution, coverage) with percentile strip.",
        ("kpis", "summary"), ("2x1", "2x2", "3x1", "1x2"), "2x1", 150, 104, "wide",
    ),
    _spec(
        "HeroMetricTile", "glance", "Hero Metric Tile",
        "Single high-contrast headline measurement (mean/median) with unit and dispersion spark.",
        ("kpis", "summary"), ("1x1", "2x1", "2x2"), "1x1", 145, 100, "square",
    ),
    _spec(
        "DeltaBadgeTile", "glance", "Mean vs Median Skew Tile",
        "Compact comparison of mean vs median showing whether extremes pull values upward or downward.",
        ("kpis", "summary"), ("1x1", "2x1", "2x2"), "1x1", 145, 100, "square",
    ),
    _spec(
        "RangeSpanTile", "glance", "Min–Max Range Span",
        "Visualizes observed minimum, IQR core (P25–P75), and maximum extremes along one clean bar.",
        ("kpis", "distribution"), ("1x1", "2x1", "3x1", "2x2"), "2x1", 150, 100, "wide",
    ),
    _spec(
        "CoverageRatioTile", "glance", "Valid Pixel Coverage",
        "Shows valid mapped percentage vs masked/NoData pixels for the active layer.",
        ("kpis", "summary"), ("1x1", "2x1"), "1x1", 145, 100, "square",
    ),
    _spec(
        "ExtremePairTile", "glance", "Low/High Extremes Pair",
        "Side-by-side P02 low tail and P98 high tail bounds for rapid threshold orientation.",
        ("kpis", "distribution"), ("1x1", "2x1", "2x2"), "1x1", 145, 100, "square",
    ),
    _spec(
        "QualityHealthTile", "glance", "Layer Precision & Spread",
        "Displays IQR stability, standard deviation, and layer bit-depth/nodata health.",
        ("kpis", "summary"), ("1x1", "2x1", "2x2"), "1x1", 145, 100, "square",
    ),
    _spec(
        "GridResolutionTile", "glance", "Grid Cell & CRS Tile",
        "Reports spatial grid dimensions, approximate meter resolution, and CRS projection.",
        ("kpis", "summary"), ("1x1", "2x1"), "1x1", 145, 100, "square",
    ),
    _spec(
        "DominantClassTile", "glance", "Leading Class / Bin",
        "Highlights the single largest land-cover class or histogram bin by share (%).",
        ("ranked", "categorical", "kpis"), ("1x1", "2x1", "2x2"), "1x1", 145, 100, "square",
    ),
    _spec(
        "ScientificTakeawayCard", "glance", "Grounded Scientific Takeaway",
        "Concise data-grounded summary citing the leading class/bin share, layer average, grid size, and coverage.",
        ("ranked", "categorical", "kpis", "summary"), ("2x1", "2x2", "3x1", "3x2"), "2x2", 210, 130, "wide",
    ),

    # ── Family 2: Gauges & Thresholds (10) ─────────────────────────────────────
    _spec(
        "SemiArcGauge", "gauges", "Average vs Range Gauge",
        "180-degree gauge showing where the average value sits from typical low to typical high.",
        ("kpis", "summary"), ("1x1", "2x2", "2x1"), "2x2", 155, 120, "square",
    ),
    _spec(
        "RadialProgressDial", "gauges", "Coverage Dial Ring",
        "Circular dial showing mapped area percentage (%) with a central readout.",
        ("kpis", "summary"), ("1x1", "2x2"), "1x1", 145, 104, "square",
    ),
    _spec(
        "BulletTargetBar", "gauges", "Typical Range & Average",
        "Compares the average and median values against the overall low-to-high range.",
        ("kpis", "distribution"), ("2x1", "3x1", "2x2"), "2x1", 210, 104, "wide",
    ),
    _spec(
        "ThresholdMeter", "gauges", "Top 25% Share Meter",
        "Shows how much of the area falls in the highest 25% versus the lower 75%.",
        ("distribution", "combo", "kpis"), ("1x1", "2x1", "2x2"), "2x1", 155, 104, "wide",
    ),
    _spec(
        "BalanceScaleGauge", "gauges", "Median Balance Gauge",
        "Symmetric balance indicator showing relative offset of median from the midpoint.",
        ("kpis", "distribution"), ("2x1", "2x2"), "2x1", 180, 108, "wide",
    ),
    _spec(
        "SkewnessMeter", "gauges", "Distribution Skew Meter",
        "Diverging meter indicating left-skew, symmetric, or right-skew distribution shape.",
        ("kpis", "distribution"), ("1x1", "2x1", "2x2"), "2x1", 155, 104, "wide",
    ),
    _spec(
        "CoverageRingGauge", "gauges", "Dual Coverage & Dominance Ring",
        "Concentric ring comparing valid raster pixels vs top-class concentration.",
        ("kpis", "categorical", "ranked"), ("2x2", "2x1"), "2x2", 200, 155, "square",
    ),
    _spec(
        "ConfidenceDial", "gauges", "Consistency Dial",
        "Dial measuring how consistent or varied values are across the mapped area.",
        ("kpis", "summary"), ("1x1", "2x2"), "2x2", 155, 120, "square",
    ),
    _spec(
        "RiskIndexGauge", "gauges", "Top-10% Peak Gauge",
        "Intensity dial highlighting where the top-10% extreme values stand in the full range.",
        ("kpis", "distribution"), ("2x2", "2x1"), "2x2", 200, 155, "square",
    ),
    _spec(
        "ConcentrationMeter", "gauges", "Dominance Concentration",
        "Measures top-2 class share concentration (%) on a clean horizontal scale.",
        ("ranked", "categorical"), ("2x1", "3x1", "2x2"), "2x1", 210, 108, "wide",
    ),

    # ── Family 3: Distributions & Curves (10) ──────────────────────────────────
    _spec(
        "DistributionPlot", "distributions", "Histogram + KDE Plot",
        "Full histogram with smooth kernel density curve and key quantile markers.",
        ("distribution", "combo"), ("2x2", "3x2", "4x2", "2x3"), "3x2", 220, 160, "wide",
    ),
    _spec(
        "KdeDensityCurve", "distributions", "Smooth Density Profile",
        "Continuous kernel density curve highlighting primary peaks and tail decay.",
        ("distribution",), ("2x2", "3x2", "4x2"), "2x2", 220, 155, "wide",
    ),
    _spec(
        "CumulativeCdfCurve", "distributions", "Cumulative Share Curve",
        "Smooth rising curve showing the percentage of the area below each value.",
        ("distribution", "combo"), ("2x2", "3x2", "4x2"), "2x2", 220, 160, "wide",
    ),
    _spec(
        "PercentileLadder", "distributions", "Low-to-High Value Ladder",
        "Visual stepped ladder from lowest 2% to highest 98% values with proportional fill bars.",
        ("distribution", "kpis"), ("2x2", "2x3", "3x2"), "2x2", 210, 165, "tall",
    ),
    _spec(
        "QuantileStripPlot", "distributions", "Spread & Middle-50% Strip",
        "Horizontal summary placing average, median, and outer low/high values in one view.",
        ("distribution", "kpis"), ("2x1", "3x1", "3x2", "4x2"), "3x2", 220, 155, "wide",
    ),
    _spec(
        "LogScaleHistogram", "distributions", "Rare Extremes Histogram",
        "Bar chart highlighting rare extreme high and low values clearly alongside common ones.",
        ("distribution",), ("2x2", "3x2", "4x2"), "3x2", 220, 160, "wide",
    ),
    _spec(
        "TailOutlierPlot", "distributions", "Typical vs Extreme Values",
        "Highlights area share in the lowest 10%, middle 80% typical range, and highest 10% extreme.",
        ("distribution", "combo"), ("2x2", "3x2"), "2x2", 220, 155, "wide",
    ),
    _spec(
        "BimodalPeakPlot", "distributions", "Local Peak Detector Curve",
        "Area density plot annotating primary and secondary peaks along the value axis.",
        ("distribution",), ("2x2", "3x2", "4x2"), "3x2", 220, 160, "wide",
    ),
    _spec(
        "ZScoreDistribution", "distributions", "Above vs Below Average Curve",
        "Shows how far values sit above or below the overall average.",
        ("distribution",), ("2x2", "3x2", "4x2"), "2x2", 220, 160, "wide",
    ),
    _spec(
        "ValueFrequencyArea", "distributions", "Frequency Share Area",
        "Smooth area profile of pixel frequency % across value intervals.",
        ("distribution",), ("2x2", "3x2", "4x2"), "2x2", 220, 155, "wide",
    ),

    # ── Family 4: Composition & Part-to-Whole (10) ─────────────────────────────
    _spec(
        "DonutBreakdown", "composition", "Donut Share Breakdown",
        "Proportional ring chart showing class or category area share (%) with center total.",
        ("categorical", "ranked"), ("2x2", "3x2", "2x3"), "2x2", 215, 165, "square",
    ),
    _spec(
        "NestedTreemap", "composition", "Area Share Treemap",
        "Space-filling nested rectangles scaled strictly by category area share (%).",
        ("categorical", "ranked"), ("2x2", "3x2", "4x2"), "2x2", 220, 160, "flexible",
    ),
    _spec(
        "SunburstHierarchy", "composition", "Sunburst Share Hierarchy",
        "Radial multi-segment sunburst grouping primary vs secondary area classes.",
        ("categorical", "ranked"), ("2x2", "2x3"), "2x2", 215, 165, "square",
    ),
    _spec(
        "WaffleGridShare", "composition", "100-Cell Waffle Share",
        "10x10 unit grid where each square represents 1% of valid mapped area.",
        ("categorical", "ranked"), ("2x2", "2x3"), "2x2", 210, 160, "square",
    ),
    _spec(
        "StackedShareBar", "composition", "100% Stacked Composition",
        "Single horizontal stacked bar plus category legend showing exact whole-layer split.",
        ("categorical", "ranked"), ("2x1", "3x1", "3x2", "4x2"), "2x1", 215, 110, "wide",
    ),
    _spec(
        "ProportionalBubbles", "composition", "Proportional Class Bubbles",
        "Scaled circular packed bubbles sized by category percentage share.",
        ("categorical", "ranked"), ("2x2", "3x2"), "2x2", 215, 160, "square",
    ),
    _spec(
        "AreaShareWaterfall", "composition", "Cumulative Share Waterfall",
        "Stepwise waterfall chart adding category contributions toward 100% total area.",
        ("categorical", "ranked"), ("3x2", "4x2", "2x2"), "3x2", 230, 160, "wide",
    ),
    _spec(
        "DominanceSplitBar", "composition", "Leader vs Remainder Split",
        "Contrasts the #1 dominant class against all remaining categories combined.",
        ("categorical", "ranked"), ("2x1", "3x1", "2x2"), "2x1", 200, 108, "wide",
    ),
    _spec(
        "ClassCoverageGrid", "composition", "Compact Class Share Matrix",
        "Clean multi-column card grid listing every class color swatch and exact % share.",
        ("categorical", "ranked"), ("2x2", "2x3", "3x2"), "2x2", 210, 155, "flexible",
    ),
    _spec(
        "PartToWholeStrip", "composition", "Segmented Share Ribbon",
        "Minimal proportional ribbon with inline percentage badges for top categories.",
        ("categorical", "ranked"), ("2x1", "3x1", "4x2"), "2x1", 200, 108, "wide",
    ),

    # ── Family 5: Rankings & Comparisons (10) ──────────────────────────────────
    _spec(
        "RankedBarChart", "rankings", "Ranked Share Bar Chart",
        "Horizontal bar comparison sorted from highest to lowest area or value.",
        ("ranked", "categorical"), ("2x2", "3x2", "2x3", "4x2"), "2x2", 215, 155, "flexible",
    ),
    _spec(
        "LollipopRanking", "rankings", "Lollipop Ranked Plot",
        "Clean thin-stem lollipop chart reducing visual ink when ranking many classes.",
        ("ranked", "categorical"), ("2x2", "3x2", "2x3"), "2x2", 215, 160, "flexible",
    ),
    _spec(
        "DumbbellComparison", "rankings", "Gap-to-Leader Dumbbell",
        "Dumbbell dots comparing each category share against the overall mean share.",
        ("ranked", "categorical"), ("2x2", "3x2", "4x2"), "3x2", 220, 160, "wide",
    ),
    _spec(
        "TopBottomContrast", "rankings", "Highest vs Lowest Contrast",
        "Compares the top 2 leading categories directly against the bottom 2 categories.",
        ("ranked", "categorical"), ("2x2", "2x1", "3x2"), "2x2", 200, 145, "flexible",
    ),
    _spec(
        "HorizontalDotPlot", "rankings", "Ordered Dot Ranking",
        "Cleveland-style horizontal dot plot for precise perceptual share comparison.",
        ("ranked", "categorical"), ("2x2", "3x2", "2x3"), "2x2", 215, 160, "flexible",
    ),
    _spec(
        "PictorialUnitBar", "rankings", "Segmented Unit Rank Bars",
        "Quantized segmented rank bars comparing relative magnitude across classes.",
        ("ranked", "categorical"), ("2x2", "3x2", "2x3"), "2x2", 215, 160, "flexible",
    ),
    _spec(
        "ParetoRankedCurve", "rankings", "Pareto 80/20 Bar + Line",
        "Ranked bars paired with cumulative percentage line highlighting dominant drivers.",
        ("ranked", "categorical", "combo"), ("3x2", "4x2", "2x2"), "3x2", 230, 160, "wide",
    ),
    _spec(
        "NormalizedRankBar", "rankings", "Relative-to-Peak Bars",
        "Scales every class relative to the top-ranked class (100%) to highlight ratios.",
        ("ranked", "categorical"), ("2x2", "3x2"), "2x2", 215, 155, "flexible",
    ),
    _spec(
        "DeviationDivergingBar", "rankings", "Deviation from Mean Share",
        "Positive/negative diverging bars showing classes above or below equal share.",
        ("ranked", "categorical"), ("2x2", "3x2", "4x2"), "2x2", 220, 160, "wide",
    ),
    _spec(
        "CategoryLeaderTable", "rankings", "Ranked Metric Ledger",
        "Structured crisp ledger showing rank, label, exact percentage, and visual meter.",
        ("ranked", "categorical"), ("2x2", "2x3", "3x2"), "2x3", 220, 170, "tall",
    ),

    # ── Family 6: Temporal & Trends (10) ───────────────────────────────────────
    _spec(
        "TimeSeriesPlot", "temporal", "Profile / Time Series Line",
        "Smooth line + area chart tracking values across dates or ordered spatial stations.",
        ("timeseries", "spatial_profile", "combo", "timeline"), ("2x2", "3x2", "4x2"), "3x2", 220, 155, "wide",
    ),
    _spec(
        "TemporalAnimationPlayer", "temporal", "Globe Temporal Player",
        "Interactive Play/Pause scrubber synchronizing multi-date frames directly on the 3D globe.",
        ("timeline",), ("2x2", "2x3", "3x2", "4x2"), "2x2", 230, 180, "wide",
    ),
    _spec(
        "StepChangeSeries", "temporal", "Stepped Regime Series",
        "Step-line progression emphasizing discrete jumps between dates or transect zones.",
        ("timeseries", "spatial_profile", "timeline"), ("2x2", "3x2", "4x2"), "3x2", 220, 155, "wide",
    ),
    _spec(
        "AnomalyBandSeries", "temporal", "Mean-Centered Anomaly Band",
        "Diverging green/rose area series highlighting above-mean vs below-mean intervals.",
        ("timeseries", "spatial_profile", "timeline"), ("2x2", "3x2", "4x2"), "3x2", 220, 160, "wide",
    ),
    _spec(
        "CumulativeTrajectory", "temporal", "Cumulative Gain Trajectory",
        "Running cumulative progression curve across sequential steps.",
        ("timeseries", "spatial_profile", "timeline"), ("2x2", "3x2", "4x2"), "2x2", 220, 155, "wide",
    ),
    _spec(
        "PeriodDeltaBars", "temporal", "Step-to-Step Change Bars",
        "Signed change bars showing gain or drop from each step to the next.",
        ("timeseries", "spatial_profile", "timeline"), ("2x2", "3x2", "4x2"), "2x2", 220, 155, "wide",
    ),
    _spec(
        "RollingMeanSeries", "temporal", "Raw + Smoothed Trend",
        "Overlays a moving-average trend line on raw sequential observations.",
        ("timeseries", "spatial_profile", "timeline"), ("3x2", "4x2", "2x2"), "3x2", 230, 160, "wide",
    ),
    _spec(
        "CalendarIntensityStrip", "temporal", "Sequential Heat Strip",
        "Compact color-graded heat strip encoding intensity across sequential epochs.",
        ("timeseries", "spatial_profile", "timeline"), ("2x1", "3x1", "3x2", "4x2"), "3x2", 215, 130, "wide",
    ),
    _spec(
        "PhaseComparisonLines", "temporal", "Baseline vs Late-Phase Curve",
        "Compares first-half vs second-half progression overlaid on one shared axis.",
        ("timeseries", "spatial_profile", "timeline"), ("2x2", "3x2", "4x2"), "3x2", 220, 160, "wide",
    ),
    _spec(
        "VelocityRateChart", "temporal", "Rate-of-Change Velocity",
        "Highlights acceleration and peak inflection points along the series.",
        ("timeseries", "spatial_profile", "timeline"), ("2x2", "3x2"), "2x2", 220, 155, "wide",
    ),

    # ── Family 7: Relationships & Multivariate (10) ────────────────────────────
    _spec(
        "ScatterRegression", "relationships", "Scatter + Linear Fit",
        "Cross-layer XY scatter plot with OLS regression line and R2 readout.",
        ("scatter",), ("2x2", "3x2", "4x2", "2x3"), "2x2", 220, 165, "square",
    ),
    _spec(
        "ComboBarLine", "relationships", "Dual-Axis Bar + Cumulative %",
        "Combined histogram bars with overlaid cumulative % or secondary trend curve.",
        ("combo", "distribution", "timeseries"), ("2x2", "3x2", "4x2"), "3x2", 230, 160, "wide",
    ),
    _spec(
        "ResidualScatterPlot", "relationships", "Regression Residual Scatter",
        "Plots deviation of sampled points above and below the linear trend line.",
        ("scatter",), ("2x2", "3x2", "4x2"), "2x2", 220, 165, "wide",
    ),
    _spec(
        "HexDensityScatter", "relationships", "Binned Point Density Grid",
        "2D density heatmap summarizing clustered cross-layer XY point concentration.",
        ("scatter",), ("2x2", "3x2"), "2x2", 220, 165, "square",
    ),
    _spec(
        "DualAxisComparison", "relationships", "Split-Metric Histogram Overlay",
        "Overlays cumulative share ribbon with bin density for cross-reading thresholds.",
        ("combo", "distribution"), ("3x2", "4x2", "2x2"), "3x2", 230, 160, "wide",
    ),
    _spec(
        "BubbleCorrelation", "relationships", "Scaled Magnitude Scatter",
        "Scatter view sizing points by joint XY intensity to expose high-leverage zones.",
        ("scatter",), ("2x2", "3x2"), "2x2", 220, 165, "square",
    ),
    _spec(
        "SlopeChangeGraph", "relationships", "Low-to-High Slope Graph",
        "Connects lower-quartile and upper-quartile endpoints across dual metrics.",
        ("scatter", "combo"), ("2x2", "3x2"), "2x2", 215, 160, "square",
    ),
    _spec(
        "BivariateContourPlot", "relationships", "Cross-Layer Envelope Band",
        "Binned XY median curve bounded by local scatter envelope.",
        ("scatter",), ("2x2", "3x2", "4x2"), "3x2", 220, 165, "wide",
    ),
    _spec(
        "QuadrantScatterPlot", "relationships", "4-Quadrant Median Split",
        "Crosshair XY scatter dividing sampled pixels into High/High vs Low/Low quadrants.",
        ("scatter",), ("2x2", "3x2"), "2x2", 220, 165, "square",
    ),
    _spec(
        "BandRatioScatter", "relationships", "Normalized Ratio Index Plot",
        "Visualizes Y/X ratio progression across sampled values to expose non-linearity.",
        ("scatter",), ("2x2", "3x2"), "2x2", 220, 160, "wide",
    ),

    # ── Family 8: Spread, Variance & Groups (10) ───────────────────────────────
    _spec(
        "BoxViolinPlot", "spread", "Range & Middle-50% Box Plot",
        "Displays minimum, 25th %, median, 75th %, and maximum across zones or compass sectors.",
        ("boxplot",), ("2x2", "3x2", "4x2", "2x3"), "2x2", 220, 160, "flexible",
    ),
    _spec(
        "SymmetricViolinPlot", "spread", "Symmetric Sector Spread",
        "Mirrored chart comparing upper vs lower spread by sector or zone.",
        ("boxplot",), ("2x2", "3x2", "4x2"), "2x2", 220, 165, "flexible",
    ),
    _spec(
        "ErrorBarIntervals", "spread", "Median & Middle-50% Bars",
        "Clean center median dot with middle-50% vertical spread bars across groups.",
        ("boxplot",), ("2x2", "3x2", "4x2"), "2x2", 215, 160, "flexible",
    ),
    _spec(
        "RangeWhiskerPlot", "spread", "Min–Max Range Plot",
        "Shows the full minimum-to-maximum range and median value per group.",
        ("boxplot",), ("2x2", "3x2", "4x2"), "3x2", 220, 160, "wide",
    ),
    _spec(
        "IqrRibbonBand", "spread", "Middle-50% Ribbon Band",
        "Continuous shaded 25th–75th % band with central median line across groups.",
        ("boxplot",), ("2x2", "3x2", "4x2"), "3x2", 220, 160, "wide",
    ),
    _spec(
        "GroupMedianDotPlot", "spread", "Ordered Group Median Dots",
        "Sorts spatial sectors or zones by median value for fast hotspot spotting.",
        ("boxplot",), ("2x2", "3x2", "2x3"), "2x2", 215, 155, "flexible",
    ),
    _spec(
        "VarianceComparisonBar", "spread", "Middle-50% Spread Width Bars",
        "Compares middle-50% spread width per group to spotlight localized variation.",
        ("boxplot",), ("2x2", "3x2"), "2x2", 215, 155, "flexible",
    ),
    _spec(
        "DispersionRadar", "spread", "Multi-Zone Median Radar",
        "Polar spider radar comparing median vs 75th % across spatial sectors.",
        ("boxplot",), ("2x2", "2x3"), "2x2", 215, 165, "square",
    ),
    _spec(
        "QuartileHeatmapStrip", "spread", "Zone Low-to-High Heat Table",
        "Color-graded table showing lowest, middle, and highest values per group.",
        ("boxplot",), ("2x2", "3x2", "4x2"), "3x2", 220, 160, "wide",
    ),
    _spec(
        "SpreadSummaryMatrix", "spread", "Group Spread Summary",
        "Compact table listing median and middle-50% range for every group.",
        ("boxplot",), ("2x2", "2x3", "3x2"), "2x3", 220, 165, "tall",
    ),

    # ── Family 9: Flows, Matrices & Transitions (10) ───────────────────────────
    _spec(
        "SankeyFlow", "flows", "Sankey Transition Flow",
        "Weighted multi-stage ribbon diagram showing pixel conversions between states.",
        ("sankey",), ("3x2", "4x2", "2x3", "2x2"), "3x2", 230, 170, "wide",
    ),
    _spec(
        "HeatmapMatrix", "flows", "2D Transition / Matrix Heatmap",
        "Color-encoded 2D matrix comparing pairwise classes or layer correlations.",
        ("matrix",), ("2x2", "3x2", "4x2", "2x3"), "2x2", 220, 165, "square",
    ),
    _spec(
        "TransitionChordBar", "flows", "Top Conversion Pairs Bar",
        "Ranks the largest source -> target transition fluxes by area/count.",
        ("sankey",), ("2x2", "3x2", "2x3"), "2x2", 220, 160, "flexible",
    ),
    _spec(
        "NetGainLossBars", "flows", "Net Gain vs Loss Balance",
        "Signed diverging bars showing net positive gain vs net loss per class.",
        ("sankey", "matrix"), ("2x2", "3x2", "4x2"), "2x2", 220, 160, "wide",
    ),
    _spec(
        "StateChangeMatrix", "flows", "Condensed Change Ledger",
        "Compact intensity grid highlighting the strongest off-diagonal transitions.",
        ("matrix", "sankey"), ("2x2", "3x2"), "2x2", 220, 165, "square",
    ),
    _spec(
        "PersistenceTurnoverBar", "flows", "Stable vs Changed Split",
        "Compares unchanged persistence against active turnover per class.",
        ("sankey", "matrix"), ("2x2", "3x2"), "2x2", 220, 160, "wide",
    ),
    _spec(
        "FlowMagnitudeList", "flows", "Top Transition Flux List",
        "Clean scannable list of the top source -> target flows with proportional bars.",
        ("sankey",), ("2x2", "2x3", "3x2"), "2x3", 215, 165, "tall",
    ),
    _spec(
        "CrossClassMatrix", "flows", "Row-Normalized Matrix",
        "2D matrix normalized by row share (%) to reveal relative conversion rates.",
        ("matrix",), ("2x2", "3x2"), "2x2", 220, 165, "square",
    ),
    _spec(
        "DirectionalShiftBars", "flows", "Inflow vs Outflow Bars",
        "Grouped positive/negative bars comparing total inflow and outflow per state.",
        ("sankey",), ("2x2", "3x2", "4x2"), "3x2", 225, 160, "wide",
    ),
    _spec(
        "FluxBalanceChart", "flows", "Gross Turnover Funnel",
        "Visualizes gross gains, gross losses, and net balance across transitions.",
        ("sankey", "matrix"), ("2x2", "3x2"), "2x2", 220, 160, "wide",
    ),

    # ── Family 10: Geospatial & Interactive Tools (10) ─────────────────────────
    _spec(
        "ToolWorkbench", "geospatial", "Interactive Scientific Tool",
        "Task-specific Docker Python micro-kernel tool with live parameters and globe overlay.",
        ("tool", "kpis"), ("2x2", "2x3", "2x4"), "2x3", 280, 210, "tall",
    ),
    _spec(
        "PolarRose", "geospatial", "Directional Gradient Rose",
        "Polar rose diagram showing directional energy across compass bearings.",
        ("polar",), ("2x2", "2x3", "3x2"), "2x2", 210, 160, "square",
    ),
    _spec(
        "SpatialTransectProfile", "geospatial", "West-to-East Transect Profile",
        "Elevation/intensity profile sampled along the West->East spatial transect.",
        ("spatial_profile", "timeseries"), ("2x2", "3x2", "4x2"), "3x2", 220, 155, "wide",
    ),
    _spec(
        "QuadrantCompassGrid", "geospatial", "NW/NE/SW/SE Compass Card",
        "2x2 compass layout mapping median & spread values directly onto NW, NE, SW, SE sectors.",
        ("boxplot", "kpis"), ("2x2", "2x3"), "2x2", 210, 160, "square",
    ),
    _spec(
        "BoundingBoxFootprint", "geospatial", "WGS84 Bounds & Footprint",
        "Displays West/South/East/North geographic bounds, pixel grid, and resolution.",
        ("kpis", "summary"), ("2x1", "2x2", "3x1"), "2x1", 200, 110, "wide",
    ),
    _spec(
        "ElevationSlopeProfile", "geospatial", "Transect Gradient Slope",
        "Shows local step-to-step spatial gradient magnitude along the active transect.",
        ("spatial_profile", "timeseries"), ("2x2", "3x2", "4x2"), "2x2", 220, 155, "wide",
    ),
    _spec(
        "AspectRoseCompass", "geospatial", "Compass Dominance Sectors",
        "Polar line/polygon envelope showing directional anisotropy across 8/12 bearings.",
        ("polar",), ("2x2", "2x3"), "2x2", 210, 165, "square",
    ),
    _spec(
        "SpatialHotspotStrip", "geospatial", "Transect Hotspot Peak Strip",
        "Color-coded West->East hotspot strip flagging peak vs baseline segments.",
        ("spatial_profile",), ("2x1", "3x1", "3x2", "4x2"), "2x1", 210, 110, "wide",
    ),
    _spec(
        "LayerComparisonCard", "geospatial", "Layer Bounds & Context",
        "Summarizes active GeoTIFF file metadata, valid coverage, unit, and range bounds.",
        ("kpis", "summary"), ("2x1", "2x2"), "2x1", 200, 110, "wide",
    ),
    _spec(
        "SpectralBandProfile", "geospatial", "Sibling Layers Range Profile",
        "Compares min/mean/max spans across workspace GeoTIFF layers when available.",
        ("kpis", "spatial_profile"), ("2x2", "3x2", "4x2"), "2x2", 220, 155, "wide",
    ),
]


BENTO_WIDGET_CATALOG: Dict[str, Dict[str, Any]] = dict(_ALL_SPECS)

assert len(BENTO_WIDGET_CATALOG) == 100, (
    f"BENTO_WIDGET_CATALOG must contain exactly 100 unique widgets, found {len(BENTO_WIDGET_CATALOG)}"
)


def is_valid_bento_widget(widget_id: Optional[str]) -> bool:
    return isinstance(widget_id, str) and widget_id in BENTO_WIDGET_CATALOG


def is_analytical_chart(widget_id: Optional[str]) -> bool:
    """Return True if `widget_id` is a genuine multi-row analytical chart/player (excluding KPI/micro strips and ToolWorkbench)."""
    spec = BENTO_WIDGET_CATALOG.get(str(widget_id or ""))
    if not spec or widget_id == "ToolWorkbench":
        return False
    if spec.get("family") in ("glance", "gauges"):
        return False
    ps = parse_size(spec.get("default_size"))
    return bool(ps and ps[1] >= 2)


def widgets_for_data_kind(data_kind: str) -> List[str]:
    """Dynamically return all widget IDs whose `data_kinds` accepts `data_kind`."""
    kind = str(data_kind or "").strip().lower()
    return [
        wid
        for wid, spec in BENTO_WIDGET_CATALOG.items()
        if kind in spec["data_kinds"]
    ]


def build_bento_shortlist(
    manifest: List[Dict[str, Any]],
    seed: int = 0,
    max_items: int = 36,
) -> List[Dict[str, Any]]:
    """
    Build a dynamically filtered, balanced, seed-rotated widget shortlist from
    `BENTO_WIDGET_CATALOG` using only widgets compatible with the actual workspace
    `DatasetManifest` (zero hardcoding per task).
    """
    compat_ids: set[str] = set()
    for entry in manifest or []:
        for wid in entry.get("compatibleWidgets") or []:
            if wid in BENTO_WIDGET_CATALOG:
                compat_ids.add(wid)

    # Always keep ToolWorkbench eligible when workspace has files/KPIs
    compat_ids.add("ToolWorkbench")

    by_family: Dict[str, List[str]] = {fam: [] for fam in FAMILY_NAMES}
    for wid, spec in BENTO_WIDGET_CATALOG.items():
        if wid in compat_ids:
            by_family[spec["family"]].append(wid)

    chosen: List[str] = []
    # Always include ToolWorkbench first, and TemporalAnimationPlayer whenever available
    if "ToolWorkbench" in compat_ids:
        chosen.append("ToolWorkbench")
    if "TemporalAnimationPlayer" in compat_ids:
        chosen.append("TemporalAnimationPlayer")

    # Guarantee 3 distinct 1x1-capable tiles and 1 distinct 2x1 strip so real charts keep most slots
    one_by_one_pool = [
        wid for wid, spec in BENTO_WIDGET_CATALOG.items()
        if wid in compat_ids and "1x1" in spec["supported_sizes"]
    ]
    two_by_one_pool = [
        wid for wid, spec in BENTO_WIDGET_CATALOG.items()
        if wid in compat_ids and "2x1" in spec["supported_sizes"] and "1x1" not in spec["supported_sizes"]
    ]
    for pool, quota in ((one_by_one_pool, 3), (two_by_one_pool, 1)):
        if not pool:
            continue
        for step in range(min(quota, len(pool))):
            cand = pool[(seed + step) % len(pool)]
            if cand not in chosen and len(chosen) < max_items:
                chosen.append(cand)

    round_idx = 0
    while len(chosen) < max_items:
        added_this_round = False
        for fam_offset in range(len(FAMILY_NAMES)):
            fam = FAMILY_NAMES[(fam_offset + seed) % len(FAMILY_NAMES)]
            pool = by_family[fam]
            if not pool:
                continue
            pick = pool[(round_idx + seed) % len(pool)]
            if pick not in chosen:
                chosen.append(pick)
                added_this_round = True
                if len(chosen) >= max_items:
                    break
        if not added_this_round:
            # Try scanning remaining entries in pools
            remaining = [
                wid
                for fam in FAMILY_NAMES
                for wid in by_family[fam]
                if wid not in chosen
            ]
            if not remaining:
                break
            chosen.append(remaining[seed % len(remaining)])
        round_idx += 1

    return [BENTO_WIDGET_CATALOG[wid] for wid in chosen]
