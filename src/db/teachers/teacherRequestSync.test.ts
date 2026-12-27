import { expect, test } from 'vitest';
import {
    MaxTeacherRequestLength as server,
    TeacherRequestsCollection as serverCollection,
} from '../../../functions/src/teacherRequest';
import {
    MaxTeacherRequestLength,
    TeacherRequestsCollection,
} from './teacherRequest';

test('the form allows what the server accepts, in the collection it writes', () => {
    expect(MaxTeacherRequestLength).toBe(server);
    expect(TeacherRequestsCollection).toBe(serverCollection);
});
