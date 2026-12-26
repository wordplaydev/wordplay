import type { FormattedText } from '#locale/LocaleText.ts';
import type { ButtonText, FieldText } from '#locale/UITexts.ts';

type PageText = {
    /** [plain] The header for the teach page. */
    header: string;
    prompt: {
        /** [formatted] No classes */
        none: FormattedText;
        /** [formatted] One or more classes */
        some: FormattedText;
    };
    error: {
        /** [formatted] When unable to check teacher status or classes */
        offline: FormattedText;
        /** [formatted] When not logged in */
        login: FormattedText;
        /** [formatted] When logged in, but not a teacher */
        teacher: FormattedText;
    };
    /** Asking to become a teacher, for someone who is not one yet */
    request: {
        /** The field where someone says where and whom they teach */
        about: FieldText;
        /** The button that sends the request */
        submit: ButtonText;
        /** [formatted] Shown once a request is waiting to be decided */
        pending: FormattedText;
        /** [formatted] Shown when a request was turned down, with an address to write to */
        denied: FormattedText;
        /** [formatted] Shown above the form, which stays inactive, when the account has no email address, which a teacher must have */
        ineligible: FormattedText;
        /** [formatted] When the request couldn't be sent */
        failed: FormattedText;
    };
    link: {
        /** [plain] The prompt to create a new class */
        new: string;
    };
};

export type { PageText as default };
