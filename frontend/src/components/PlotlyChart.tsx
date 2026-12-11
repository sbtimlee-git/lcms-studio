import React, { useEffect, useRef } from 'react';
import Plotly from 'plotly.js-dist-min';
import type * as PlotlyTypes from 'plotly.js';

interface PlotlyChartProps {
  data: PlotlyTypes.Data[];
  layout: Partial<PlotlyTypes.Layout>;
  config?: Partial<PlotlyTypes.Config>;
  className?: string;
  style?: React.CSSProperties;
  onClick?: (evt: PlotlyTypes.PlotMouseEvent) => void;
  onSelected?: (evt: PlotlyTypes.PlotSelectionEvent) => void;
  onRelayout?: (evt: PlotlyTypes.PlotRelayoutEvent) => void;
}

type PlotlyDiv = HTMLDivElement & {
  on?: (ev: string, fn: (arg: unknown) => void) => void;
  removeAllListeners?: (ev: string) => void;
};

export const PlotlyChart: React.FC<PlotlyChartProps> = ({
  data,
  layout,
  config,
  className,
  style,
  onClick,
  onSelected,
  onRelayout,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const handlersRef = useRef({ onClick, onSelected, onRelayout });
  handlersRef.current = { onClick, onSelected, onRelayout };

  useEffect(() => {
    const el = containerRef.current as PlotlyDiv | null;
    if (!el) return;

    const mergedConfig: Partial<PlotlyTypes.Config> = {
      responsive: true,
      displaylogo: false,
      modeBarButtonsToRemove: ['lasso2d', 'autoScale2d'],
      ...config,
    };

    type ReactArgs = Parameters<typeof Plotly.react>;
    Plotly.react(
      el,
      data as unknown as ReactArgs[1],
      layout as unknown as ReactArgs[2],
      mergedConfig as unknown as ReactArgs[3],
    ).then(() => {
      if (typeof el.on === 'function') {
        el.removeAllListeners?.('plotly_click');
        el.removeAllListeners?.('plotly_selected');
        el.removeAllListeners?.('plotly_relayout');
        el.on('plotly_click', (ev: unknown) => {
          handlersRef.current.onClick?.(ev as PlotlyTypes.PlotMouseEvent);
        });
        el.on('plotly_selected', (ev: unknown) => {
          handlersRef.current.onSelected?.(ev as PlotlyTypes.PlotSelectionEvent);
        });
        el.on('plotly_relayout', (ev: unknown) => {
          handlersRef.current.onRelayout?.(ev as PlotlyTypes.PlotRelayoutEvent);
        });
      }
    });
  }, [data, layout, config]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (containerRef.current) {
        try {
          Plotly.Plots.resize(containerRef.current);
        } catch {
          // ignore during unmount
        }
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      try {
        Plotly.purge(el);
      } catch {
        // ignore
      }
    };
  }, []);

  return <div ref={containerRef} className={className} style={style} />;
};
