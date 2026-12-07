import { revalidatePath } from "next/cache";
import {
  authorizeApprovedAdmin,
  isAdminItemDeletionEnabled,
  jsonResponse,
  parseItemInput,
} from "../shared";
import { isItemPhotoPathForId } from "@/item-photos";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const authorization = await authorizeApprovedAdmin(request);
  if (!authorization.ok) return authorization.response;
  const { id } = await context.params;

  try {
    const { data, error } = await authorization.client
      .from("items")
      .select(
        "id, title, description, retail_value, minimum_bid, bid_increment, donor_url, category, image_urls, status, created_at",
      )
      .eq("id", id)
      .maybeSingle();

    if (error) {
      console.error("Could not load the requested auction item.", error);
      return jsonResponse(
        { message: "This item could not be loaded. Check the reviewed admin SELECT policy." },
        503,
      );
    }
    if (!data) return jsonResponse({ message: "Auction item not found." }, 404);
    return jsonResponse({ item: data }, 200);
  } catch (error) {
    console.error("Auction item lookup failed.", error);
    return jsonResponse(
      { message: "This item could not be loaded. Check the database connection." },
      503,
    );
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const authorization = await authorizeApprovedAdmin(request);
  if (!authorization.ok) return authorization.response;
  const { id } = await context.params;

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return jsonResponse({ message: "The item form data must be valid JSON." }, 400);
  }

  const validation = parseItemInput(input);
  if (!validation.ok) {
    return jsonResponse({ message: validation.message }, 400);
  }
  if (
    validation.item.image_urls?.some(
      (imageUrl) =>
        imageUrl.startsWith("items/") &&
        !isItemPhotoPathForId(imageUrl, id),
    )
  ) {
    return jsonResponse(
      { message: "Each uploaded photo must belong to this item." },
      400,
    );
  }

  try {
    const { data, error } = await authorization.client
      .from("items")
      .update(validation.item)
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) {
      console.error("Supabase rejected the auction item update.", error);
      return jsonResponse(
        {
          message:
            "The database did not save this item. Check the reviewed schema and RLS setup; your entries are still in the form.",
        },
        400,
      );
    }
    if (!data) return jsonResponse({ message: "Auction item not found." }, 404);

    return jsonResponse(
      {
        id: data.id,
        message:
          validation.item.status === "published"
            ? "Item published successfully."
            : "Draft saved successfully.",
      },
      200,
    );
  } catch (error) {
    console.error("Auction item update failed.", error);
    return jsonResponse(
      {
        message:
          "The item could not be saved. Check the database connection; your entries are still in the form.",
      },
      503,
    );
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const authorization = await authorizeApprovedAdmin(request);
  if (!authorization.ok) return authorization.response;
  if (!isAdminItemDeletionEnabled()) {
    return jsonResponse(
      {
        message:
          "Item deletion is disabled until the live database dependencies are reviewed and verified.",
      },
      503,
    );
  }

  const { id } = await context.params;

  try {
    const { data: item, error: lookupError } = await authorization.client
      .from("items")
      .select("id, status")
      .eq("id", id)
      .maybeSingle();

    if (lookupError) {
      console.error("Could not check the auction item before deletion.", lookupError);
      return jsonResponse(
        { message: "This item could not be checked before deletion." },
        503,
      );
    }
    if (!item) return jsonResponse({ message: "Auction item not found." }, 404);
    if (item.status !== "draft" && item.status !== "published") {
      return jsonResponse(
        { message: "Only draft or published items can be deleted." },
        409,
      );
    }

    const { data: deletedItem, error: deleteError } = await authorization.client
      .from("items")
      .delete()
      .eq("id", id)
      .in("status", ["draft", "published"])
      .select("id")
      .maybeSingle();

    if (deleteError) {
      console.error("Supabase rejected the auction item deletion.", deleteError);
      if (deleteError.code === "23503") {
        return jsonResponse(
          {
            message: "Cannot delete an item with bidding or result history",
          },
          409,
        );
      }
      return jsonResponse(
        {
          message:
            "The database did not delete this item. Check the reviewed DELETE permission and RLS policy.",
        },
        400,
      );
    }
    if (!deletedItem || deletedItem.id !== id) {
      return jsonResponse(
        {
          message:
            "The item is no longer eligible for deletion. Refresh the list and try again.",
        },
        409,
      );
    }

    revalidatePath("/", "page");
    revalidatePath("/admin/items", "page");

    return jsonResponse(
      {
        id: deletedItem.id,
        message:
          item.status === "published"
            ? "Published item deleted successfully."
            : "Draft deleted successfully.",
      },
      200,
    );
  } catch (error) {
    console.error("Auction item deletion failed.", error);
    return jsonResponse(
      {
        message:
          "The item could not be deleted because the database connection failed.",
      },
      503,
    );
  }
}
