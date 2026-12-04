"use client";

import NextLink, { useLinkStatus } from "next/link";
import { useEffect, type ComponentProps } from "react";
import { useConnection } from "./connection/connection";

function Pending() {
  const { pending } = useLinkStatus();
  const { hold } = useConnection();
  useEffect(() => (pending ? hold() : undefined), [pending, hold]);
  return null;
}

export default function Link({ children, ...props }: ComponentProps<typeof NextLink>) {
  return (
    <NextLink {...props}>
      {children}
      <Pending />
    </NextLink>
  );
}
