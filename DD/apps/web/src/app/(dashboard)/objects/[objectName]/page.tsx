"use client";

import { useParams } from "next/navigation";
import { ObjectList } from "@/components/dynamic/object-list";

export default function ObjectListPage() {
  const params = useParams();
  return <ObjectList objectName={params.objectName as string} />;
}
