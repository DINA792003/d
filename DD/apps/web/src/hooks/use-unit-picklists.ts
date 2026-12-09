"use client";

import * as React from "react";
import { objectManagerApi } from "@/lib/api";

export interface UnitPicklistOption {
  label: string;
  value: string;
  isActive: boolean;
  isDefault: boolean;
  displayOrder: number;
}

export interface UnitPicklistField {
  name: string;
  label: string;
  fieldType: string;
  required: boolean;
  editable: boolean;
  visible: boolean;
  isActive: boolean;
  isSystemField: boolean;
  defaultValue?: string | null;
  picklistValues?: UnitPicklistOption[];
}

export function activePicklistValues(field: UnitPicklistField | undefined) {
  if (!field?.isActive || field.visible === false || field.fieldType !== "picklist") return [];
  return (field?.picklistValues || [])
    .filter((option) => option.isActive)
    .sort((left, right) => left.displayOrder - right.displayOrder);
}

export function defaultPicklistValue(field: UnitPicklistField | undefined) {
  const options = activePicklistValues(field);
  return options.find((option) => option.isDefault)?.value
    || options.find((option) => option.value === field?.defaultValue)?.value
    || options[0]?.value
    || "";
}

export function useUnitPicklists() {
  const [fields, setFields] = React.useState<UnitPicklistField[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let active = true;
    objectManagerApi.getObject("Unit")
      .then((response) => {
        const objectFields = response.data?.data?.fields;
        if (!Array.isArray(objectFields)) {
          throw new Error("The Unit object did not return field configuration.");
        }
        const configuredPicklists = ["Unit_Type__c", "Status__c"].map((name) =>
          objectFields.find((field: UnitPicklistField) =>
            field.name === name
            && field.fieldType === "picklist"
            && field.isActive
            && field.visible !== false,
          ),
        );
        if (configuredPicklists.some((field) => !field || !activePicklistValues(field).length)) {
          throw new Error("The Unit Type and Status picklists need at least one active option in Object Manager.");
        }
        if (active) setFields(objectFields);
      })
      .catch((cause: any) => {
        if (active) {
          setError(cause?.response?.data?.error || cause?.message || "Unit field configuration could not be loaded.");
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => { active = false; };
  }, []);

  const typeField = fields.find((field) => field.name === "Unit_Type__c");
  const statusField = fields.find((field) => field.name === "Status__c");
  const typeOptions = activePicklistValues(typeField);
  const statusOptions = activePicklistValues(statusField);

  return {
    typeField,
    statusField,
    typeOptions,
    statusOptions,
    isLoading,
    error,
  };
}
