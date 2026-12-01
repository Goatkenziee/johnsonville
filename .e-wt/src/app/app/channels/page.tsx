import type { Metadata } from "next";
import { ChannelsList } from "@/components/director/productions-list";

export const metadata: Metadata = { title: "Channels" };

export default function ChannelsPage() {
  return <ChannelsList />;
}
