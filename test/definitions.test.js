import { test } from 'node:test';
import assert from 'node:assert/strict';
import { definitionsOf } from '../public/model/definitions.js';

/** @typedef {import('../public/model/code-language.js').CodeLanguage} CodeLanguage */
/** @typedef {import('../public/model/definitions.js').Reach} Reach */

/**
 * What each line is told to be for a name, where it is not what is expected.
 * @param {string} name
 * @param {readonly (readonly [CodeLanguage | undefined, string, Reach | undefined])[]} lines
 */
function mistold(name, lines) {
  const { reachOf } = definitionsOf(name);
  return lines.filter(([language, line, expected]) => reachOf(line, language) !== expected).map(([language, line]) => ({ language, line, told: reachOf(line, language) }));
}

// A line that defines the name for the whole project — a function, a type, a method, a property, a variable of a file's
// top, in the languages a project is written in, an interface's member without a body too — is told from one using it
test('reachOf_Should_TellLineDefiningNameForProjectFromOneUsingIt', () => {
  assert.deepEqual(
    mistold('save', [
      ['javascript', 'export function save({ root, order }) {', 'project'],
      ['javascript', 'export async function* save(dir) {', 'project'],
      ['javascript', 'const save = ({ root }) => {', 'project'],
      ['javascript', 'let save = function () {', 'project'],
      ['javascript', '  save: async (order) => {', 'project'],
      ['javascript', '  save(order) {', 'project'],
      ['javascript', '  async save(order, { keep = () => true } = {}) {', 'project'],
      ['javascript', '  static async save(', 'project'],
      ['javascript', 'export default class save extends View {', 'project'],
      ['javascript', ' * @typedef {{ root: string }} save — a source', 'project'],
      // a long line comes cut around the name
      ['javascript', '…id: string) => void, close: () => void }} save — the panel…', 'project'],
      ['typescript', 'export type save = { root: string };', 'project'],
      ['typescript', '  save(order: Order): Promise<void>;', 'project'],
      ['typescript', '  save?(order: Order, done: () => void): void', 'project'],
      ['typescript', '  async save(order: Order): Promise<{ ok: true }> {', 'project'],
      ['typescript', '  readonly save: number;', 'project'],
      ['typescript', '  save?: number;', 'project'],
      ['typescript', '  private save = 0;', 'project'],
      ['python', 'def save(root):', 'project'],
      ['python', 'class save(Base):', 'project'],
      ['python', 'save = 3', 'project'],
      ['rust', 'fn save(root: &str) -> View {', 'project'],
      ['rust', 'pub struct save {', 'project'],
      ['go', 'func (s *Server) save(root string) View {', 'project'],
      ['go', 'type save struct {', 'project'],
      ['kotlin', '    fun save(order: Order) {', 'project'],
      ['csharp', '    public async Task<View> save(string root)', 'project'],
      ['csharp', '    public Task<Dictionary<string, List<int>>> save<T>(T order)', 'project'],
      ['csharp', '    Task<Order> save(int id, CancellationToken stop);', 'project'],
      ['csharp', '    void save(Order order);', 'project'],
      ['csharp', '    (bool ok, string error) save(Order order);', 'project'],
      ['csharp', '    void IRepository.save(Order order)', 'project'],
      ['csharp', '    private static readonly int save = 3;', 'project'],
      ['csharp', '    public required string save { get; init; }', 'project'],
      ['csharp', '    string save { get; }', 'project'],
      ['csharp', '    public decimal save => Items.Sum(item => item.Price);', 'project'],
      ['csharp', '    public string save', 'project'],
      ['csharp', 'public sealed record save(string Root);', 'project'],
      ['cpp', '#define save 1', 'project'],

      ['javascript', "import { save } from './orders.js';", undefined],
      ['typescript', "import { read, type save } from './orders.js';", undefined],
      ['typescript', '  type save,', undefined],
      ['typescript', '  const kept = { save: 1, at: now };', undefined],
      ['javascript', "const { save } = await import('../src/orders.js');", undefined],
      ['javascript', '  const kept = save({ ...order, at: now });', undefined],
      ['javascript', '  return save(order);', undefined],
      ['javascript', '  if (save(order)) {', undefined],
      ['javascript', '  void save(order);', undefined],
      ['javascript', '  save(order, () => {', undefined],
      ['javascript', '  save(function () {', undefined],
      ['javascript', 'export default save;', undefined],
      ['javascript', '// function save draws the tree', undefined],
      ['javascript', " * @typedef {import('./orders.js').save} save", undefined],
      ['javascript', 'const kept = await save(order);', undefined],
      ['csharp', '    var kept = save(root);', undefined],
      ['csharp', '        return save(order);', undefined],
      ['csharp', '        await save(order);', undefined],
      ['csharp', '        else save(order);', undefined],
      ['csharp', '        select save(order)', undefined],
      ['csharp', '        return save;', undefined],
    ]),
    [],
  );
});

// A variable is known in the body it is in, a parameter or a loop's name in the block after its line: another file's
// `order` is not the one meant there. A type in the same place, a call's argument and a condition define nothing
test('reachOf_Should_KeepVariableToItsBody_AndParameterToItsFunction', () => {
  assert.deepEqual(
    mistold('order', [
      ['javascript', '  const order = read(id);', 'body'],
      ['javascript', '  let order;', 'body'],
      ['javascript', '  const { total, order } = read(id);', 'body'],
      ['javascript', '  for (const order of orders) {', 'head'],
      ['javascript', '  for (const [id, order] of orders) {', 'head'],
      ['javascript', 'function save(id, order) {', 'head'],
      ['javascript', '  save({ id, order }) {', 'head'],
      ['javascript', '  const paid = orders.filter((order) => order.paid);', 'head'],
      ['javascript', '  const paid = orders.filter(order => order.paid);', 'head'],
      ['javascript', ' * @param {Order} order — to save', 'head'],
      ['typescript', '  constructor(private readonly order: Order) {', 'head'],
      ['typescript', 'export const save = async (order: Order): Promise<void> => {', 'head'],
      ['python', '    order = read(id)', 'body'],
      ['python', 'def save(id, order=None):', 'head'],
      ['python', '    for order in orders:', 'body'],
      ['python', 'with read(id) as order:', 'body'],
      ['go', '\torder, err := read(id)', 'body'],
      ['go', 'func save(id int, order *Order) error {', 'head'],
      ['rust', '    let mut order = read(id);', 'body'],
      ['rust', 'fn save(id: u32, order: &Order) {', 'head'],
      ['csharp', '        var order = await Read(id);', 'body'],
      ['csharp', '        Order order = Read(id);', 'body'],
      ['csharp', '        Order? order;', 'body'],
      // a line of a long head
      ['csharp', '        Order order,', 'headLine'],
      ['csharp', '        Order order)', 'headLine'],
      ['typescript', '  order: Order,', 'headLine'],
      ['javascript', '  order,', 'headLine'],
      ['python', '    order=None,', 'headLine'],
      ['csharp', '    public void Save(int id, Order order, CancellationToken stop)', 'head'],
      ['csharp', '        foreach (var order in orders)', 'head'],
      ['csharp', '        if (found is Order order)', 'body'],
      ['csharp', '        if (!TryRead(id, out var order))', 'body'],
      ['csharp', '        var paid = orders.Where(order => order.Paid);', 'head'],
      ['java', '        for (Order order : orders) {', 'head'],

      ['javascript', '  if (order) {', undefined],
      ['javascript', '  while (next(order)) {', undefined],
      ['javascript', '  const total = sum(order, (line) => line.price);', undefined],
      ['csharp', '        Save(id, order);', undefined],
      ['csharp', '        order.Paid = true;', undefined],
      ['csharp', '        if (order is null) return;', undefined],
      ['csharp', '        throw order;', undefined],
      ['python', 'save(order=order)', undefined],
    ]),
    [],
  );
  assert.deepEqual(mistold('Order', [['typescript', 'export const save = async (order: Order): Promise<void> => {', undefined], ['csharp', '    public void Save(Order order)', undefined]]), []);
});

// What implements a name: a type that extends or implements it, whatever else it takes; a method that has a body, or
// the words of a class's member — an interface's own line has neither. A type only of the name is none
test('implements_Should_TellTypeOfThatBaseAndMethodWithBody', () => {
  /** @type {readonly (readonly [string, CodeLanguage, string, boolean])[]} */
  const lines = [
    ['Store', 'csharp', 'public sealed class OrderStore(IDb db) : Base(db), Store', true],
    ['Store', 'csharp', 'public interface IOrderStore : Store', true],
    ['Store', 'typescript', 'export class OrderStore extends Base implements Store {', true],
    ['Store', 'javascript', 'class OrderStore extends Store {', true],
    ['Store', 'java', 'public class OrderStore implements Closeable, Store {', true],
    ['Store', 'kotlin', 'class OrderStore(private val db: Db) : Store {', true],
    ['Store', 'python', 'class OrderStore(Store):', true],
    ['Store', 'rust', 'impl Store for OrderStore {', true],
    ['Store', 'cpp', 'class OrderStore : public Store {', true],
    ['Store', 'csharp', 'public class Cache : ICache<Store>', false],
    ['Store', 'csharp', 'public class Cache<T> : ICache where T : Store', false],
    ['Store', 'csharp', 'public interface Store', false],
    ['Store', 'rust', 'impl Store {', false],
    ['Store', 'typescript', 'const kept: Store = open();', false],

    ['save', 'csharp', '    public async Task<Order> save(Order order)', true],
    ['save', 'csharp', '    public override void save(Order order) => db.Add(order);', true],
    ['save', 'typescript', '  async save(order: Order): Promise<void> {', true],
    ['save', 'javascript', '  save: async (order) => {', true],
    ['save', 'python', '    def save(self, order):', true],
    ['save', 'go', 'func (s *Store) save(order Order) error {', true],
    ['save', 'csharp', '    Task<Order> save(Order order);', false],
    ['save', 'csharp', '    public abstract void save(Order order);', false],
    ['save', 'typescript', '  save(order: Order): Promise<void>;', false],
    ['save', 'csharp', '    public string save { get; }', true],
    ['save', 'csharp', '    string save { get; }', false],
    ['save', 'typescript', '  save: (order: Order) => void;', false],
    ['save', 'typescript', '  save(order: Order, done: () => void): void;', false],
    ['save', 'csharp', '        await store.save(order);', false],
  ];

  assert.deepEqual(
    lines.filter(([name, language, line, expected]) => definitionsOf(name).implements(line, language) !== expected).map(([, language, line]) => ({ language, line })),
    [],
  );
});

// A record's parameters are its properties, known wherever it is: C# writes them with a capital, a method's without one
test('reachOf_Should_TakeRecordsParametersForItsProperties', () => {
  assert.deepEqual(
    mistold('Total', [
      ['csharp', 'public sealed record Order(int Id, decimal Total);', 'project'],
      ['csharp', '    decimal? Total = null,', 'project'],
      ['csharp', '    decimal Total);', 'project'],
      ['csharp', '        return Sum(order.Id, order.Total);', undefined],
      ['csharp', '        var paid = new Order(Id: 1, Total: 2);', undefined],
    ]),
    [],
  );
});

// A selection that is not a bare name, and a name of signs a pattern has a meaning for, are taken as written: they
// neither break the look-up nor find lines they are not in
test('reachOf_Should_TakeNameWithPatternCharactersAsWritten', () => {
  const told = (/** @type {string} */ name, /** @type {string} */ line) => definitionsOf(name).reachOf(line, 'javascript');

  assert.deepEqual([told('foo(', 'function foo() {}'), told('x|y', 'const y = 1;'), told('a.b', 'const aXb = 1;'), told('$$', 'const $$ = all;'), told('$$', 'const $ = one;')], [undefined, undefined, undefined, 'project', undefined]);
});
