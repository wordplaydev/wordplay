import type { FormattedText, Template } from '#locale/LocaleText.ts';

type CalculatorText = {
    /** [plain] The heading over the cost calculator */
    header: string;
    /** [formatted] What the calculator estimates, what it starts from, and who designed its model */
    explanation: FormattedText;
    /** [plain] The slider for how many classes use Wordplay */
    classes: string;
    /** [plain] The slider for how many students are in each class */
    students: string;
    /** [plain] The slider for how many lessons each class has a week */
    lessons: string;
    /** [plain] The slider for how many minutes each lesson lasts */
    minutes: string;
    /** [plain] The slider for how many people use Wordplay outside a class */
    creators: string;
    /** [plain] The slider for how many hours a week each of those people creates */
    hours: string;
    /** [plain] The estimated monthly cost; $cost is an amount of money already formatted with its currency */
    total: Template<['cost']>;
    /** [plain] How much class time a gift pays for; $gift is an amount of money already formatted with its currency */
    gift: Template<['gift', '#hours']>;
    /** [plain] The heading over the list of what the money is spent on */
    breakdown: string;
    /** [plain] The column heading for what a service is in the list of costs */
    service: string;
    /** [plain] The column heading for what a service costs a month in the list of costs */
    cost: string;
    /** [plain] Names of what the money is spent on, in the list of costs */
    services: {
        /** [plain] Reading saved projects and other documents from the database */
        reads: string;
        /** [plain] Saving projects and other documents to the database */
        writes: string;
        /** [plain] Removing documents from the database */
        deletes: string;
        /** [plain] Keeping saved documents in the database */
        storage: string;
        /** [plain] Code that runs on our servers */
        functions: string;
        /** [plain] Sending the website's pages and code to browsers */
        hosting: string;
        /** [plain] Sending sign-in and notification emails */
        mail: string;
        /** [plain] Checking that visitors are people and not bots */
        checks: string;
        /** [plain] Translating creators' projects into other languages */
        translation: string;
        /** [plain] Services that cost the same every month however much Wordplay is used */
        fixed: string;
    };
    /** [plain] What the database really did in the last 30 days; $reads and $writes are numbers of documents */
    actual: Template<['reads', 'writes']>;
    /** [plain] When the prices were last compared with what the services charge; $date is a date */
    checked: Template<['date']>;
};

type PageText = {
    /** [formatted] The label for the link and header */
    header: FormattedText;
    /** [formatted] The explanation of the link */
    prompt: FormattedText;
    /** [formatted] The content of the page */
    content: FormattedText[];
    /** The estimate of what running Wordplay costs */
    calculator: CalculatorText;
};

export type { PageText as default };
