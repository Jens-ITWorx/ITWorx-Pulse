import { copy } from './copy';

export type DashboardVariable = { name: string; type: string; label: string; default: string; options?: string[] };

export type VariableErrors = Record<string, string>;
const variableTypes = ['server', 'entity', 'container', 'application', 'disk', 'pool', 'service', 'time-range', 'enum'];
const text = copy.editor.variables;

export function validateVariables(variables: DashboardVariable[]): VariableErrors {
  const errors: VariableErrors = {};
  if (variables.length > 30) errors.form = text.errors.tooMany;
  const names = new Set<string>();
  variables.forEach((variable, index) => {
    const prefix = 'variables.' + index;
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(variable.name)) errors[prefix + '.name'] = text.errors.nameFormat;
    if (names.has(variable.name)) errors[prefix + '.name'] = text.errors.nameUnique;
    names.add(variable.name);
    if (!variableTypes.includes(variable.type)) errors[prefix + '.type'] = text.errors.typeUnsupported;
    if (!variable.label.trim()) errors[prefix + '.label'] = text.errors.labelRequired;
    if (variable.options && variable.options.length > 1000) errors[prefix + '.options'] = text.errors.tooManyOptions;
    if ((variable.type === 'entity' || variable.type === 'server') && variable.options?.length && !variable.options.includes(variable.default)) errors[prefix + '.default'] = text.errors.defaultNotAllowed;
  });
  return errors;
}

type Props = { variables: DashboardVariable[]; onChange: (variables: DashboardVariable[]) => void };

export function DashboardVariablesEditor({ variables, onChange }: Props) {
  const errors = validateVariables(variables);
  const error = (key: string) => errors[key] ? <p className="field-error">{errors[key]}</p> : null;
  const update = (index: number, change: (variable: DashboardVariable) => DashboardVariable) => onChange(variables.map((variable, current) => current === index ? change(variable) : variable));
  const add = () => onChange([...variables, { name: 'variable' + (variables.length + 1), type: 'time-range', label: text.newLabel, default: '1h', options: ['live', '15m', '1h', '6h', '24h', '7d'] }]);
  const remove = (index: number) => onChange(variables.filter((_, current) => current !== index));
  return <section className="variable-editor card" aria-labelledby="variable-editor-title">
    <div className="card-heading"><div><p className="card-kicker">{text.kicker}</p><h2 id="variable-editor-title">{text.title}</h2></div><button className="button button--secondary" type="button" onClick={add}>{text.add}</button></div>
    <p className="card-copy">{text.intro}</p>
    {errors.form && <p className="field-error" role="alert">{errors.form}</p>}
    {variables.length === 0 && <p className="card-copy">{text.empty}</p>}
    <div className="variable-list">{variables.map((variable, index) => { const prefix = 'variables.' + index; const options = variable.options ?? []; return <article className="variable-row" key={index}><div className="config-fields"><label htmlFor={prefix + '-name'}>{text.name}<input id={prefix + '-name'} value={variable.name} onChange={(event) => update(index, (item) => ({ ...item, name: event.target.value }))} /></label><label htmlFor={prefix + '-label'}>{text.label}<input id={prefix + '-label'} value={variable.label} onChange={(event) => update(index, (item) => ({ ...item, label: event.target.value }))} /></label></div>{error(prefix + '.name')}{error(prefix + '.label')}<div className="config-fields"><label htmlFor={prefix + '-type'}>{text.type}<select id={prefix + '-type'} value={variable.type} onChange={(event) => update(index, (item) => ({ ...item, type: event.target.value }))}>{variableTypes.map((type) => <option key={type} value={type}>{type}</option>)}</select></label><label htmlFor={prefix + '-default'}>{text.default}{(variable.type === 'entity' || variable.type === 'server') && options.length > 0 ? <select id={prefix + '-default'} value={variable.default} onChange={(event) => update(index, (item) => ({ ...item, default: event.target.value }))}>{options.map((option) => <option key={option} value={option}>{option}</option>)}</select> : <input id={prefix + '-default'} value={variable.default} disabled={variable.type === 'entity' || variable.type === 'server'} onChange={(event) => update(index, (item) => ({ ...item, default: event.target.value }))} />}</label></div>{error(prefix + '.type')}{error(prefix + '.default')}<label htmlFor={prefix + '-options'}>{text.options}<input id={prefix + '-options'} value={options.join(',')} placeholder={text.optionsPlaceholder} onChange={(event) => update(index, (item) => ({ ...item, options: event.target.value.split(',').map((option) => option.trim()).filter(Boolean) }))} /></label>{error(prefix + '.options')}<button className="button button--secondary variable-remove" type="button" onClick={() => remove(index)}>{text.remove}</button></article>; })}</div>
  </section>;
}
