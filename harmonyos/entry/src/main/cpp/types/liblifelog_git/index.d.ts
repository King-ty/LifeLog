interface LifeLogGit {
  execute(root: string, systemRoots: string, request: string): Promise<string>;
}

declare const git: LifeLogGit;
export default git;
