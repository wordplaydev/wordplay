import type { FormattedText, Template } from '#locale/LocaleText.ts';
import type { ButtonText, FieldText } from '#locale/UITexts.ts';

type PageText = {
    /** [plain] Header for the class page*/
    header: string;
    subheader: {
        /** [plain] The teachers header */
        teachers: string;
        /** [plain] The student header */
        students: string;
        /** [plain] The galleries header */
        galleries: string;
        /** [plain] Header over adding a student who already has an account */
        existing: string;
        /** [plain] Header over creating an account for a student who has none */
        new: string;
        /** [plain] Header over giving a student a new password */
        password: string;
    };
    prompt: {
        /** [formatted] Encourage galleries */
        gallery: FormattedText;
        /** [formatted] Explain deletion */
        delete: FormattedText;
        /** [formatted] Explain adding a student who already has an account, by username or email */
        existing: FormattedText;
        /** [formatted] Explain creating an account for a student who joins the class late */
        newstudent: FormattedText;
        /** [formatted] Confirm a new student account, and say to write its password down now */
        created: Template<['username']>;
        /** [formatted] Explain giving a new password to a student who forgot theirs, and which students it works for */
        password: FormattedText;
        /** [formatted] Confirm a student's new password, and say to write it down now */
        changed: Template<['username']>;
    };
    field: {
        /** The name of the class */
        name: FieldText;
        /** The description of the class */
        description: FieldText;
        /** Delete class */
        delete: ButtonText;
        /** Create a new student account in this class */
        create: ButtonText;
        /** Give the chosen student a new password */
        password: ButtonText;
        /** [plain] Names the menu for choosing which student gets a new password */
        student: string;
    };
    error: {
        /** [plain] Couldn't find the requested class */
        notfound: string;
        /** [plain]Couldn't create a gallery*/
        gallery: string;
        /** [plain] The class already has as many students as a class may have */
        limit: string;
        /** [plain] A new student account couldn't be created */
        create: string;
        /** [plain] A student's password couldn't be changed */
        password: string;
        /** [plain] This teacher didn't create the student's account, so can't change its password */
        notyours: string;
    };
};

export type { PageText as default };
