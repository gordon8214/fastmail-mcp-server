import { Email, FastmailClient } from './fastmail-client.js';

export interface EmailAnalytics {
  emailVolume: {
    totalEmails: number;
    sentEmails: number;
    receivedEmails: number;
    periodStart: string;
    periodEnd: string;
  };

  topSenders: Array<{
    email: string;
    name?: string;
    count: number;
    percentage: number;
  }>;

  activityPatterns: {
    byHour: Array<{ hour: number; count: number }>;
    byDay: Array<{ day: string; count: number }>;
    byMonth: Array<{ month: string; count: number }>;
  };

  folderUsage: Array<{
    folderName: string;
    emailCount: number;
    percentage: number;
  }>;

  contentInsights: {
    averageEmailLength: number;
    totalAttachments: number;
    commonKeywords: Array<{ word: string; frequency: number }>;
    subjectAnalysis: Array<{ pattern: string; count: number }>;
  };

  responseMetrics: {
    averageResponseTime: number;
    unreadCount: number;
    unreadPercentage: number;
    oldestUnread?: string;
  };
}

const DEFAULT_MAX_EMAILS = 1000;

export class EmailAnalyticsEngine {
  private readonly userEmail: string;

  constructor(private fastmailClient: FastmailClient) {
    this.userEmail = fastmailClient.userEmail;
  }

  async generateAnalytics(
    options: {
      startDate?: string;
      endDate?: string;
      maxEmails?: number;
      includeContent?: boolean;
    } = {}
  ): Promise<EmailAnalytics> {
    const {
      startDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
      endDate = new Date().toISOString(),
      maxEmails = DEFAULT_MAX_EMAILS,
      includeContent = true
    } = options;

    console.error(`Generating analytics from ${startDate} to ${endDate}`);

    const emails = await this.getEmailsInPeriod(startDate, endDate, maxEmails);

    console.error(`Analyzing ${emails.length} emails...`);

    return {
      emailVolume: this.calculateVolumeAnalytics(emails, startDate, endDate),
      topSenders: this.calculateSenderAnalytics(emails),
      activityPatterns: this.calculateTemporalAnalytics(emails),
      folderUsage: await this.calculateFolderAnalytics(emails),
      contentInsights: includeContent ? this.calculateContentAnalytics(emails) : {
        averageEmailLength: 0,
        totalAttachments: 0,
        commonKeywords: [],
        subjectAnalysis: []
      },
      responseMetrics: this.calculateResponseMetrics(emails)
    };
  }

  async getVolumeAnalytics(days: number = 30): Promise<EmailAnalytics['emailVolume']> {
    const endDate = new Date().toISOString();
    const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const emails = await this.getEmailsInPeriod(startDate, endDate, DEFAULT_MAX_EMAILS);
    return this.calculateVolumeAnalytics(emails, startDate, endDate);
  }

  async getTopSenders(limit: number = 10, days: number = 30): Promise<EmailAnalytics['topSenders']> {
    const endDate = new Date().toISOString();
    const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const emails = await this.getEmailsInPeriod(startDate, endDate, DEFAULT_MAX_EMAILS);
    return this.calculateSenderAnalytics(emails).slice(0, limit);
  }

  async getActivityPatterns(days: number = 30): Promise<EmailAnalytics['activityPatterns']> {
    const endDate = new Date().toISOString();
    const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const emails = await this.getEmailsInPeriod(startDate, endDate, DEFAULT_MAX_EMAILS);
    return this.calculateTemporalAnalytics(emails);
  }

  async generateEmailReport(days: number = 30): Promise<string> {
    const analytics = await this.generateAnalytics({
      startDate: new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString(),
      endDate: new Date().toISOString(),
      maxEmails: DEFAULT_MAX_EMAILS,
      includeContent: true
    });

    return this.formatAnalyticsReport(analytics, days);
  }

  /**
   * Pull both Inbox and Sent in parallel, paginate inside the window, and dedupe by id.
   * An email can live in multiple mailboxes (Inbox + label), so the dedupe is required.
   */
  private async getEmailsInPeriod(startDate: string, endDate: string, maxEmails: number): Promise<Email[]> {
    const start = new Date(startDate);
    const end = new Date(endDate);

    try {
      const [inbox, sent] = await Promise.all([
        this.fastmailClient.getMailboxByRole('inbox'),
        this.fastmailClient.getMailboxByRole('sent')
      ]);

      const halfBudget = Math.max(1, Math.floor(maxEmails / 2));
      const filter = { after: start.toISOString(), before: end.toISOString() };

      const fetches: Array<Promise<{ emails: Email[]; total: number }>> = [];
      if (inbox) {
        fetches.push(this.fastmailClient.getEmailsPaged({
          mailboxId: inbox.id,
          filter,
          maxEmails: halfBudget
        }));
      }
      if (sent) {
        fetches.push(this.fastmailClient.getEmailsPaged({
          mailboxId: sent.id,
          filter,
          maxEmails: halfBudget
        }));
      }

      const results = await Promise.all(fetches);
      const seen = new Set<string>();
      const merged: Email[] = [];
      for (const { emails } of results) {
        for (const email of emails) {
          if (seen.has(email.id)) continue;
          seen.add(email.id);
          merged.push(email);
        }
      }

      return merged.filter(email => {
        const receivedDate = new Date(email.receivedAt);
        return receivedDate >= start && receivedDate <= end;
      });
    } catch (error) {
      console.error('Error fetching emails for analytics:', error);
      return [];
    }
  }

  private isFromUser(email: Email): boolean {
    return email.from?.[0]?.email?.toLowerCase() === this.userEmail;
  }

  private calculateVolumeAnalytics(emails: Email[], startDate: string, endDate: string): EmailAnalytics['emailVolume'] {
    const sentEmails = emails.filter(email => this.isFromUser(email));
    const receivedEmails = emails.filter(email => !this.isFromUser(email));

    return {
      totalEmails: emails.length,
      sentEmails: sentEmails.length,
      receivedEmails: receivedEmails.length,
      periodStart: startDate,
      periodEnd: endDate
    };
  }

  private calculateSenderAnalytics(emails: Email[]): EmailAnalytics['topSenders'] {
    const senderCounts = new Map<string, { name?: string; count: number }>();

    const receivedEmails = emails.filter(email => !this.isFromUser(email));

    receivedEmails.forEach(email => {
      const fromAddr = email.from?.[0];
      if (!fromAddr?.email) return;
      const senderEmail = fromAddr.email.toLowerCase();
      const existing = senderCounts.get(senderEmail);
      if (existing) {
        existing.count++;
      } else {
        senderCounts.set(senderEmail, {
          name: fromAddr.name,
          count: 1
        });
      }
    });

    const totalReceived = receivedEmails.length;
    return Array.from(senderCounts.entries())
      .map(([email, data]) => ({
        email,
        name: data.name,
        count: data.count,
        percentage: totalReceived > 0
          ? Math.round((data.count / totalReceived) * 100 * 100) / 100
          : 0
      }))
      .sort((a, b) => b.count - a.count);
  }

  private calculateTemporalAnalytics(emails: Email[]): EmailAnalytics['activityPatterns'] {
    const hourCounts = new Array(24).fill(0);
    const dayCounts: { [key: string]: number } = {};
    const monthCounts: { [key: string]: number } = {};

    emails.forEach(email => {
      const date = new Date(email.receivedAt);
      hourCounts[date.getHours()]++;
      const dayKey = date.toISOString().split('T')[0];
      dayCounts[dayKey] = (dayCounts[dayKey] || 0) + 1;
      const monthKey = date.toISOString().substring(0, 7);
      monthCounts[monthKey] = (monthCounts[monthKey] || 0) + 1;
    });

    return {
      byHour: hourCounts.map((count, hour) => ({ hour, count })),
      byDay: Object.entries(dayCounts)
        .map(([day, count]) => ({ day, count }))
        .sort((a, b) => a.day.localeCompare(b.day)),
      byMonth: Object.entries(monthCounts)
        .map(([month, count]) => ({ month, count }))
        .sort((a, b) => a.month.localeCompare(b.month))
    };
  }

  private async calculateFolderAnalytics(emails: Email[]): Promise<EmailAnalytics['folderUsage']> {
    const folderCounts = new Map<string, number>();

    try {
      const mailboxes = await this.fastmailClient.getMailboxes();
      const mailboxMap = new Map<string, string>();
      mailboxes.forEach(mailbox => mailboxMap.set(mailbox.id, mailbox.name));

      emails.forEach(email => {
        if (email.mailboxIds) {
          Object.keys(email.mailboxIds).forEach(mailboxId => {
            const folderName = mailboxMap.get(mailboxId) || mailboxId;
            folderCounts.set(folderName, (folderCounts.get(folderName) || 0) + 1);
          });
        }
      });

      const totalEmails = emails.length;
      return Array.from(folderCounts.entries())
        .map(([folderName, emailCount]) => ({
          folderName,
          emailCount,
          percentage: totalEmails > 0
            ? Math.round((emailCount / totalEmails) * 100 * 100) / 100
            : 0
        }))
        .sort((a, b) => b.emailCount - a.emailCount);
    } catch (error) {
      console.error('Error calculating folder analytics:', error);
      return [];
    }
  }

  private calculateContentAnalytics(emails: Email[]): EmailAnalytics['contentInsights'] {
    let totalLength = 0;
    let totalAttachments = 0;
    const wordFrequency = new Map<string, number>();
    const subjectPatterns = new Map<string, number>();

    emails.forEach(email => {
      if (email.preview) totalLength += email.preview.length;
      if (email.hasAttachment) totalAttachments++;

      if (email.subject) {
        const subject = email.subject.toLowerCase();

        if (subject.includes('re:')) {
          subjectPatterns.set('Replies (Re:)', (subjectPatterns.get('Replies (Re:)') || 0) + 1);
        }
        if (subject.includes('fwd:') || subject.includes('fw:')) {
          subjectPatterns.set('Forwards (Fwd:)', (subjectPatterns.get('Forwards (Fwd:)') || 0) + 1);
        }
        if (subject.includes('newsletter') || subject.includes('unsubscribe')) {
          subjectPatterns.set('Newsletters', (subjectPatterns.get('Newsletters') || 0) + 1);
        }
        if (subject.includes('invoice') || subject.includes('payment') || subject.includes('bill')) {
          subjectPatterns.set('Financial', (subjectPatterns.get('Financial') || 0) + 1);
        }
        if (subject.includes('meeting') || subject.includes('calendar')) {
          subjectPatterns.set('Meetings/Calendar', (subjectPatterns.get('Meetings/Calendar') || 0) + 1);
        }

        const words = subject.split(/\s+/).filter(word =>
          word.length > 3 &&
          !['from', 'with', 'your', 'this', 'that', 'have', 'will', 'been', 'were'].includes(word)
        );

        words.forEach(word => {
          const cleanWord = word.replace(/[^\w]/g, '').toLowerCase();
          if (cleanWord.length > 3) {
            wordFrequency.set(cleanWord, (wordFrequency.get(cleanWord) || 0) + 1);
          }
        });
      }
    });

    const topKeywords = Array.from(wordFrequency.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([word, frequency]) => ({ word, frequency }));

    const topSubjectPatterns = Array.from(subjectPatterns.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([pattern, count]) => ({ pattern, count }));

    return {
      averageEmailLength: emails.length > 0 ? Math.round(totalLength / emails.length) : 0,
      totalAttachments,
      commonKeywords: topKeywords,
      subjectAnalysis: topSubjectPatterns
    };
  }

  private calculateResponseMetrics(emails: Email[]): EmailAnalytics['responseMetrics'] {
    const receivedEmails = emails.filter(email => !this.isFromUser(email));
    const unreadEmails = receivedEmails.filter(email => !email.keywords?.['$seen']);

    const oldestUnread = unreadEmails.length > 0
      ? unreadEmails.reduce((oldest, email) =>
          new Date(email.receivedAt) < new Date(oldest.receivedAt) ? email : oldest
        )
      : null;

    const totalEmails = receivedEmails.length;
    const unreadCount = unreadEmails.length;

    return {
      averageResponseTime: 0,
      unreadCount,
      unreadPercentage: totalEmails > 0
        ? Math.round((unreadCount / totalEmails) * 100 * 100) / 100
        : 0,
      oldestUnread: oldestUnread?.receivedAt
    };
  }

  private formatAnalyticsReport(analytics: EmailAnalytics, days: number): string {
    const peakHours = analytics.activityPatterns.byHour
      .slice()
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);

    const report = `
EMAIL ANALYTICS REPORT (Last ${days} days)
${'='.repeat(50)}

VOLUME SUMMARY
- Total Emails: ${analytics.emailVolume.totalEmails}
- Sent: ${analytics.emailVolume.sentEmails}
- Received: ${analytics.emailVolume.receivedEmails}
- Daily Average: ${Math.round(analytics.emailVolume.totalEmails / days)} emails/day

TOP SENDERS
${analytics.topSenders.slice(0, 5).map((sender, i) =>
  `${i + 1}. ${sender.name || sender.email} (${sender.count} emails, ${sender.percentage}%)`
).join('\n') || '(none)'}

PEAK ACTIVITY HOURS
${peakHours.map((h, i) => `${i + 1}. ${h.hour}:00 - ${h.hour + 1}:00 (${h.count} emails)`).join('\n')}

FOLDER USAGE
${analytics.folderUsage.slice(0, 5).map((folder, i) =>
  `${i + 1}. ${folder.folderName}: ${folder.emailCount} emails (${folder.percentage}%)`
).join('\n')}

CONTENT INSIGHTS
- Average Email Length: ${analytics.contentInsights.averageEmailLength} characters
- Total Attachments: ${analytics.contentInsights.totalAttachments}
- Top Keywords: ${analytics.contentInsights.commonKeywords.slice(0, 3).map(k => k.word).join(', ')}

PRODUCTIVITY METRICS
- Unread Emails: ${analytics.responseMetrics.unreadCount}
- Unread Percentage: ${analytics.responseMetrics.unreadPercentage}%
${analytics.responseMetrics.oldestUnread ? `- Oldest Unread: ${new Date(analytics.responseMetrics.oldestUnread).toLocaleDateString()}` : ''}

RECOMMENDATIONS
${this.generateRecommendations(analytics)}
`;

    return report.trim();
  }

  private generateRecommendations(analytics: EmailAnalytics): string {
    const recommendations: string[] = [];

    if (analytics.responseMetrics.unreadPercentage > 20) {
      recommendations.push('- Consider setting aside specific times for email processing');
    }

    if (analytics.topSenders.length > 0 && analytics.topSenders[0].percentage > 30) {
      recommendations.push(
        `- ${analytics.topSenders[0].name || analytics.topSenders[0].email} sends 30%+ of your emails - consider filters`
      );
    }

    if (analytics.contentInsights.totalAttachments > analytics.emailVolume.totalEmails * 0.5) {
      recommendations.push('- High attachment volume - consider cloud storage integration');
    }

    const peakHour = analytics.activityPatterns.byHour.reduce(
      (max, hour, i) => hour.count > analytics.activityPatterns.byHour[max].count ? i : max,
      0
    );

    if (peakHour < 9 || peakHour > 17) {
      recommendations.push('- Most emails arrive outside business hours - consider notification schedules');
    }

    return recommendations.length > 0 ? recommendations.join('\n') : '- Your email management looks healthy!';
  }
}
