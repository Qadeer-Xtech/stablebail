export declare const describeError: (error: unknown) => {
    name?: string;
    message: string;
    code?: string | number;
    statusCode?: number;
    stack?: string;
};
export declare const jidLogFields: (jid: unknown) => {
    server?: string;
    device: number;
};
export declare const messageLogFields: (key: unknown) => {
    msgId?: string;
};
export declare const safeLogContext: (context: unknown) => Record<string, unknown>;
