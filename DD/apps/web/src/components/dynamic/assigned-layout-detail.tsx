"use client";

import * as React from "react";
import { objectManagerApi } from "@/lib/api";
import { PageLayoutSections } from "@/components/dynamic/dynamic-detail";
import type { FieldDefinition } from "@/components/dynamic/field-renderer";

interface AssignedLayoutDetailProps {
  objectName: string;
  data: Record<string, any>;
  className?: string;
  editing?: boolean;
  customFieldsOnly?: boolean;
  onFieldChange?: (fieldName: string, value: unknown) => void;
  prepareFields?: (fields: FieldDefinition[]) => FieldDefinition[];
  lookupSearchFn?: (fieldName: string, query: string) => Promise<{ id: string; label: string }[]>;
}

export function AssignedLayoutDetail({
  objectName,
  data,
  className,
  editing = false,
  customFieldsOnly = false,
  onFieldChange,
  prepareFields,
  lookupSearchFn,
}: AssignedLayoutDetailProps) {
  const [metadata, setMetadata] = React.useState<{
    fields: FieldDefinition[];
    assignedLayout: { id: string; name: string; sections: unknown } | null;
  } | null>(null);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let active = true;
    setMetadata(null);
    setError("");
    objectManagerApi.getObject(objectName)
      .then((response) => {
        if (active) setMetadata(response.data.data);
      })
      .catch((cause: any) => {
        if (active) setError(cause?.response?.data?.error || "The assigned page layout could not be loaded.");
      });
    return () => { active = false; };
  }, [objectName]);

  if (!metadata && !error) return <p className="py-6 text-center text-sm text-muted-foreground">Loading page layout...</p>;
  if (error) return <p role="alert" className="py-6 text-center text-sm text-destructive">{error}</p>;

  return (
    <div className={className}>
      <PageLayoutSections
        fields={prepareFields ? prepareFields(metadata?.fields || []) : metadata?.fields || []}
        layout={metadata?.assignedLayout || undefined}
        record={data}
        editing={editing}
        customFieldsOnly={customFieldsOnly}
        onFieldChange={onFieldChange}
        lookupSearchFn={lookupSearchFn}
      />
    </div>
  );
}
