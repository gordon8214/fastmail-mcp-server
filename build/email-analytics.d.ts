import { FastmailClient } from './fastmail-client.js';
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
        byHour: Array<{
            hour: number;
            count: number;
        }>;
        byDay: Array<{
            day: string;
            count: number;
        }>;
        byMonth: Array<{
            month: string;
            count: number;
        }>;
    };
    folderUsage: Array<{
        folderName: string;
        emailCount: number;
        percentage: number;
    }>;
    contentInsights: {
        averageEmailLength: number;
        totalAttachments: number;
        commonKeywords: Array<{
            word: string;
            frequency: number;
        }>;
        subjectAnalysis: Array<{
            pattern: string;
            count: number;
        }>;
    };
    responseMetrics: {
        averageResponseTime: number;
        unreadCount: number;
        unreadPercentage: number;
        oldestUnread?: string;
    };
}
export declare class EmailAnalyticsEngine {
    private fastmailClient;
    private readonly userEmail;
    constructor(fastmailClient: FastmailClient);
    generateAnalytics(options?: {
        startDate?: string;
        endDate?: string;
        maxEmails?: number;
        includeContent?: boolean;
    }): Promise<EmailAnalytics>;
    getVolumeAnalytics(days?: number): Promise<EmailAnalytics['emailVolume']>;
    getTopSenders(limit?: number, days?: number): Promise<EmailAnalytics['topSenders']>;
    getActivityPatterns(days?: number): Promise<EmailAnalytics['activityPatterns']>;
    generateEmailReport(days?: number): Promise<string>;
    /**
     * Pull both Inbox and Sent in parallel, paginate inside the window, and dedupe by id.
     * An email can live in multiple mailboxes (Inbox + label), so the dedupe is required.
     */
    private getEmailsInPeriod;
    private isFromUser;
    private calculateVolumeAnalytics;
    private calculateSenderAnalytics;
    private calculateTemporalAnalytics;
    private calculateFolderAnalytics;
    private calculateContentAnalytics;
    private calculateResponseMetrics;
    private formatAnalyticsReport;
    private generateRecommendations;
}
