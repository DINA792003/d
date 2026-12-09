import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("recharts", () => {
  const Container = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  const BarChart = ({ children, data }: { children?: React.ReactNode; data: unknown[] }) => (
    <div data-testid="bar-chart" data-count={data.length}>{children}</div>
  );
  const Leaf = () => null;
  return {
    ResponsiveContainer: Container,
    BarChart,
    LineChart: Container,
    AreaChart: Container,
    ScatterChart: Container,
    PieChart: Container,
    FunnelChart: Container,
    RadialBarChart: Container,
    Bar: Container,
    CartesianGrid: Leaf,
    Cell: Leaf,
    Funnel: Leaf,
    LabelList: Leaf,
    Line: Leaf,
    Area: Leaf,
    Pie: Leaf,
    RadialBar: Leaf,
    ReferenceLine: Leaf,
    Scatter: Leaf,
    Tooltip: Leaf,
    XAxis: Leaf,
    YAxis: Leaf,
  };
});

import { ReportVisualization } from "./report-visualization";

afterEach(cleanup);

describe("ReportVisualization", () => {
  it("makes a dense horizontal bar chart scrollable without omitting records", () => {
    const rows = Array.from({ length: 60 }, (_, index) => ({
      category: `Category ${index}`,
      amount: index * 10000000,
    }));
    render(
      <ReportVisualization
        rows={rows}
        chartType="bar"
        config={{ axesVersion: 2, yAxis: "category", xAxis: "amount", aggregation: "sum", numberFormat: "currency", showValues: true }}
        onDrilldown={() => undefined}
      />,
    );

    const region = screen.getByRole("region", { name: "Scrollable chart" });
    expect(region).toHaveClass("overflow-auto");
    expect(region).toHaveAttribute("tabindex", "0");
    expect(screen.getByTestId("bar-chart")).toHaveAttribute("data-count", "60");
    expect(parseInt((region.firstElementChild as HTMLElement).style.minHeight, 10)).toBeGreaterThanOrEqual(60 * 26);
    expect(parseInt((region.firstElementChild as HTMLElement).style.minWidth, 10)).toBeGreaterThan(300);
  });
});
