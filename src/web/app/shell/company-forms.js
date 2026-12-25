// The form that adds a company to the server.
import { showForm } from '../ui/form.js';

/** add({ name, handle }): makes it and gives what then() is called with. handle: what the person is called in this company. */
export const showNewCompany = ({ add, handle, then }) => showForm({
  title: 'New company', about: 'It has its own people, agents, tickets and knowledge, apart from the companies already here. You are the first person in it.', go: 'Add and open',
  fields: [{ key: 'name', label: 'Name', required: true, max: 200 },
    { key: 'handle', label: 'Your handle', value: handle, required: true, max: 64, help: 'What its agents call you, as @' + handle + ' here.' }],
  async run({ name, handle }) {
    try { then(await add({ name: name.trim(), handle: handle.trim().replace(/^@/, '') })); }
    catch (error) {
      const { companies, found = [] } = error;
      if (found.length) error.look = { says: found.length > 1 ? `There are ${found.length} new companies of that name now. ` : 'There is a new company of that name now. ',
        ways: found.map(({ id, name }) => ({ label: found.length > 1 ? `Open ${name} (${id})` : 'Open ' + name, run: () => then({ companies, made: id }) })) };
      throw error;
    }
  },
});
