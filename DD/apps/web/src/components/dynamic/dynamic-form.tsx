"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { FieldRenderer, FieldDefinition } from "./field-renderer";
import { Save, X } from "lucide-react";
import { layoutSectionsForForm, type LayoutFormSection } from "@dct-crm/shared";
import { searchRelatedRecord } from "@/lib/related-record-lookup";

const EMPTY_DATA: Record<string, unknown> = {};

interface DynamicFormProps {
  fields: FieldDefinition[];
  layout?: {
    name: string;
    sections: unknown;
  };
  initialData?: Record<string, any>;
  onSubmit: (data: Record<string, any>) => Promise<void>;
  onCancel?: () => void;
  isLoading?: boolean;
  title?: string;
  submitLabel?: string;
  lookupSearchFn?: (fieldName: string, query: string) => Promise<{ id: string; label: string }[]>;
  relatedRecordLookups?: boolean;
}

export function DynamicForm({
  fields,
  layout,
  initialData = EMPTY_DATA,
  onSubmit,
  onCancel,
  isLoading = false,
  title = "Record",
  submitLabel = "Save",
  lookupSearchFn,
  relatedRecordLookups = false,
}: DynamicFormProps) {
  const [formData, setFormData] = React.useState<Record<string, any>>(
    JSON.parse(JSON.stringify(initialData))
  );
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  React.useEffect(() => {
    setFormData(JSON.parse(JSON.stringify(initialData)));
  }, [initialData]);

  const editableFields = fields.filter(
    (f) => f.editable !== false && !f.isSystemField && f.name !== "id" && f.name !== "record_number" && f.name !== "created_by" && f.name !== "created_at" && f.name !== "updated_at" && f.name !== "is_active"
  );

  const parsedSections = layout
    ? layoutSectionsForForm(layout.sections, layout.name).filter((section) => section.showOnEdit)
    : [];

  const sections: LayoutFormSection[] = layout
    ? parsedSections
    : [{
        name: "Details",
        fields: editableFields.map((f) => f.name),
        columns: 2 as const,
        showOnEdit: true,
        showOnDetail: true,
        readOnly: {},
        required: {},
        items: [],
        tabOrder: "left-right",
      }];

  const handleChange = (fieldName: string, value: any) => {
    setFormData((prev) => ({
      ...prev,
      ...(relatedRecordLookups && fieldName === "leadId" && prev.leadId !== value
        ? { bookingId: null, receiptId: null }
        : {}),
      [fieldName]: value,
    }));
    if (errors[fieldName]) {
      setErrors((prev) => {
        const newErrors = { ...prev };
        delete newErrors[fieldName];
        return newErrors;
      });
    }
  };

  const validate = (): boolean => {
    const newErrors: Record<string, string> = {};

    const fieldsOnForm = sections.flatMap((section) =>
      section.fields
        .map((name) => fields.find((field) => field.name === name))
        .filter((field): field is FieldDefinition => field !== undefined && field.editable !== false && !section.readOnly[field.name]),
    );
    for (const field of fieldsOnForm) {
      const value = formData[field.name];
      if (field.required && (value === undefined || value === null || value === "")) {
        newErrors[field.name] = `${field.label} is required`;
        continue;
      }

      if (value !== undefined && value !== null && value !== "") {
        let hasTypeError = false;
        switch (field.fieldType) {
          case "email":
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value))) {
              newErrors[field.name] = `${field.label} must be a valid email`;
              hasTypeError = true;
            }
            break;
          case "phone":
            if (!/^[\d\s\-+()]+$/.test(String(value))) {
              newErrors[field.name] = `${field.label} must be a valid phone number`;
              hasTypeError = true;
            }
            break;
          case "url":
            try {
              new URL(String(value));
            } catch {
              newErrors[field.name] = `${field.label} must be a valid URL`;
              hasTypeError = true;
            }
            break;
          case "number":
          case "integer":
          case "decimal":
          case "currency":
          case "percentage":
            if (isNaN(Number(value))) {
              newErrors[field.name] = `${field.label} must be a valid number`;
              hasTypeError = true;
            }
            break;
        }

        if (!hasTypeError && field.validationRules && typeof field.validationRules === "object") {
          const rules = field.validationRules as any;
          if (rules.minLength && String(value).length < rules.minLength) {
            newErrors[field.name] = `${field.label} must be at least ${rules.minLength} characters`;
          }
          if (rules.maxLength && String(value).length > rules.maxLength) {
            newErrors[field.name] = `${field.label} must be at most ${rules.maxLength} characters`;
          }
          if (rules.min !== undefined && Number(value) < rules.min) {
            newErrors[field.name] = `${field.label} must be at least ${rules.min}`;
          }
          if (rules.max !== undefined && Number(value) > rules.max) {
            newErrors[field.name] = `${field.label} must be at most ${rules.max}`;
          }
        }
      }
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors((prev) => {
      const next = { ...prev };
      delete next._submit;
      return next;
    });
    if (!validate()) return;

    setIsSubmitting(true);
    try {
      await onSubmit(formData);
    } catch (error: any) {
      if (error.message) {
        setErrors({ _submit: error.message });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const getFieldByName = (name: string) =>
    fields.find((f) => f.name === name);

  const renderSection = (section: typeof sections[number]) => {
    const sectionFields = section.fields
      .map(getFieldByName)
      .filter((f): f is FieldDefinition => !!f && !f.isSystemField && f.editable !== false)
      .map((field) => ({
        ...field,
        required: section.required[field.name] || field.required,
      }));

    if (sectionFields.length === 0) return null;

    return (
      <div key={section.name} className="space-y-4">
        <h3 className="text-sm font-medium text-muted-foreground">
          {section.name}
        </h3>
        <div className={section.columns === 1 ? "grid gap-4" : "grid gap-4 md:grid-cols-2"}>
          {sectionFields.map((field) => (
            <div
              key={field.id}
              className={
                field.fieldType === "longText" ? "md:col-span-2" : ""
              }
            >
              <FieldRenderer
                field={field}
                value={formData[field.name]}
                onChange={(val) => handleChange(field.name, val)}
                disabled={section.readOnly[field.name] === true}
                error={errors[field.name]}
                lookupSearchFn={
                  lookupSearchFn
                    ? (query) => lookupSearchFn(field.name, query)
                    : relatedRecordLookups && ["leadId", "bookingId", "receiptId"].includes(field.name)
                      ? (query) => searchRelatedRecord(field.name, query, formData.leadId)
                      : undefined
                }
              />
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {errors._submit && (
        <div className="p-3 text-sm text-red-600 bg-red-50 rounded-md">
          {errors._submit}
        </div>
      )}

      {sections.map((section, index) => (
        <React.Fragment key={section.name}>
          {renderSection(section)}
          {index < sections.length - 1 && <Separator />}
        </React.Fragment>
      ))}

      <div className="flex justify-end gap-2 pt-4">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            <X className="mr-2 h-4 w-4" />
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={isSubmitting || isLoading}>
          <Save className="mr-2 h-4 w-4" />
          {isSubmitting ? "Saving..." : submitLabel}
        </Button>
      </div>
    </form>
  );
}
