import { Column, Link, Row, Section, Text } from "react-email";
import { EmailLayout, Paragraph, PrimaryButton, colors } from "./components/layout";

export type DigestBucket = "overdue" | "today" | "tomorrow";

export type DigestItem = {
  kind: "task" | "project";
  /** Task key like "JNV-24"; null for projects and general tasks. */
  key: string | null;
  title: string;
  /** Project name for a task; team name for a project. */
  context: string;
  dueDate: string;
  url: string;
};

export type DeadlineDigestProps = {
  recipientFirstName: string;
  counts: Record<DigestBucket, number>;
  /** Items listed per bucket (capped); `counts` holds the full totals. */
  sections: { bucket: DigestBucket; items: DigestItem[] }[];
  url: string;
  manageUrl: string;
};

const BUCKET_LABELS: Record<DigestBucket, string> = { overdue: "Overdue", today: "Due Today", tomorrow: "Due Tomorrow" };
const BUCKET_COLORS: Record<DigestBucket, string> = { overdue: "#c62828", today: colors.text, tomorrow: colors.secondary };

export function deadlineDigestSubject(c: Record<DigestBucket, number>) {
  const parts = [
    c.overdue && `${c.overdue} overdue`,
    c.today && `${c.today} due today`,
    c.tomorrow && `${c.tomorrow} due tomorrow`,
  ].filter(Boolean);
  return `Deadlines: ${parts.join(", ")}`;
}

export default function DeadlineDigestEmail(p: DeadlineDigestProps) {
  return (
    <EmailLayout
      preview={deadlineDigestSubject(p.counts)}
      eyebrow="Deadlines"
      heading="Your Deadline Digest"
      reason="You received this because tasks or projects you own or oversee have deadlines coming up."
      manageUrl={p.manageUrl}
    >
      <Paragraph>Hi {p.recipientFirstName}, here is what needs attention.</Paragraph>

      {p.sections.map((s) => {
        const more = p.counts[s.bucket] - s.items.length;
        return (
          <Section key={s.bucket} style={{ margin: "8px 0 20px" }}>
            <Text style={{ fontSize: "13px", fontWeight: 600, margin: "0 0 4px", color: BUCKET_COLORS[s.bucket] }}>
              {BUCKET_LABELS[s.bucket]} ({p.counts[s.bucket]})
            </Text>
            <Section style={{ borderTop: `1px solid ${colors.border}` }}>
              {s.items.map((t) => (
                <Row key={`${t.kind}-${t.url}`} style={{ borderBottom: `1px solid ${colors.border}` }}>
                  <Column style={{ padding: "10px 12px 10px 0", verticalAlign: "top" }}>
                    <Link href={t.url} style={{ fontSize: "14px", lineHeight: "20px", color: colors.text, textDecoration: "none", fontWeight: 500 }}>
                      {t.kind === "project" ? `Project: ${t.title}` : t.key ? `${t.key}  ${t.title}` : t.title}
                    </Link>
                    <Text style={{ fontSize: "13px", lineHeight: "18px", color: colors.secondary, margin: "2px 0 0" }}>{t.context}</Text>
                  </Column>
                  <Column style={{ width: "110px", padding: "10px 0", verticalAlign: "top", textAlign: "right", fontSize: "13px", lineHeight: "20px", color: colors.secondary }}>
                    {t.dueDate}
                  </Column>
                </Row>
              ))}
            </Section>
            {more > 0 && (
              <Text style={{ fontSize: "13px", lineHeight: "20px", color: colors.secondary, margin: "8px 0 0" }}>
                And {more} more.
              </Text>
            )}
          </Section>
        );
      })}

      <PrimaryButton href={p.url}>Open Dashboard</PrimaryButton>
    </EmailLayout>
  );
}

DeadlineDigestEmail.PreviewProps = {
  recipientFirstName: "Rahul",
  counts: { overdue: 1, today: 1, tomorrow: 1 },
  sections: [
    { bucket: "overdue", items: [{ kind: "task", key: "JNV-24", title: "Add offline support to the punch screen", context: "Jan Vikas", dueDate: "4 Dec 2026", url: "https://teams.example.com/tasks/a" }] },
    { bucket: "today", items: [{ kind: "project", key: null, title: "Jan Vikas", context: "Engineering", dueDate: "7 Dec 2026", url: "https://teams.example.com/projects/p" }] },
    { bucket: "tomorrow", items: [{ kind: "task", key: "JNV-31", title: "Export monthly attendance", context: "Jan Vikas", dueDate: "8 Dec 2026", url: "https://teams.example.com/tasks/b" }] },
  ],
  url: "https://teams.example.com/",
  manageUrl: "https://teams.example.com/notifications",
} satisfies DeadlineDigestProps;
