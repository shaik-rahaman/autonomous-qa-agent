/**
 * Reads the pages a test case visits after the start page, so that scripts are written from what is there.
 * It signs in once with the test data of the environment and opens links that the steps name. It presses
 * no other button and sends no other form, so it changes nothing in the application.
 */
import { Environment, getTestData, toRelativeUrl } from '../config/environments';
import { MCPClient } from '../mcp/client';
import { DOMElement, DOMResponse } from '../types';
import { roleOf } from '../execution/semantic-locator';
import { logger } from '../utils/logger';

const MAX_PAGES = 4;
/** Some applications act on a plain link */
const UNSAFE = /log\s*-?_?(out|off)|sign\s*-?_?(out|off)|delete|remove|cancel|approve|reject|submit|reset|unsubscribe/i;

export class PageExplorer {
  private browser = new MCPClient();
  private start?: DOMResponse;
  private landing?: Promise<DOMResponse | undefined>;
  private pages = new Map<string, DOMResponse>();

  constructor(
    private url: string,
    private environment?: Environment
  ) {}

  /** The page at the start address, read once. */
  async readStart(): Promise<DOMResponse> {
    return (this.start ??= await this.browser.getDomJson(this.url));
  }

  /** Later pages that the steps name. Empty when there is no sign-in form, no account for it, or the sign-in fails. */
  async readLater(steps: string[]): Promise<DOMResponse[]> {
    try {
      const landing = await (this.landing ??= this.signIn());
      if (!landing) return [];
      const pages = [landing];
      for (let i = 0; i < pages.length && pages.length < MAX_PAGES; i++) {
        for (const address of this.findLinks(pages[i].elements, steps)) {
          if (pages.length === MAX_PAGES) break;
          const page = this.pages.get(address) || (await this.browser.follow(address));
          this.pages.set(address, page);
          if (this.isInside(page.url) && !pages.some(({ url }) => url === page.url)) pages.push(page);
        }
      }
      return pages;
    } catch (error) {
      logger.warn('The pages after the start page could not be read', error instanceof Error ? error.message.split('\n')[0] : undefined);
      return [];
    }
  }

  close(): Promise<void> {
    return this.browser.close();
  }

  private async signIn(): Promise<DOMResponse | undefined> {
    const { elements, url } = await this.readStart();
    const { USERNAME, PASSWORD } = getTestData(this.environment?.name);
    // The account is only for this environment, and the start page may have led somewhere else
    if (!this.environment?.baseUrl || !USERNAME || !PASSWORD || !this.isInside(url) || !elements.some(({ type }) => type === 'password')) return undefined;
    if (!(await this.browser.signIn(USERNAME, PASSWORD))) {
      logger.warn('Could not sign in to read later pages. Scripts are written from the start page only');
      return undefined;
    }
    const landing = await this.browser.readOpenPage();
    return this.isInside(landing.url) ? landing : undefined;
  }

  private findLinks(elements: DOMElement[], steps: string[]): string[] {
    const words = ` ${steps.join(' ').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
    return elements
      .filter((element) => {
        const name = element.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
        return roleOf(element) === 'link' && name.length > 1 && words.includes(` ${name} `) && element.href && this.isInside(element.href) && !UNSAFE.test(`${name} ${element.href}`);
      })
      .map(({ href }) => href!);
  }

  private isInside = (address: string) => !!this.environment?.baseUrl && toRelativeUrl(address, this.environment.baseUrl) !== undefined;
}
