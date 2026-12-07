export type DeletableItem = {
  title: string;
  status: string;
};

export function getItemDeletionConfirmation(item: DeletableItem): string {
  return item.status === "published"
    ? `Are you sure you want to delete ${item.title}? This published item will disappear from the public catalog.`
    : `Are you sure you want to delete ${item.title}?`;
}

export function confirmItemDeletion(
  item: DeletableItem,
  confirm: (message: string) => boolean,
): boolean {
  return confirm(getItemDeletionConfirmation(item));
}
