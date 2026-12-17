import { render } from "@testing-library/react";
import { EditProfileModal } from "@/components/edit-profile-modal";
import type { Profile } from "@/types/database";

const mockForm = jest.fn((_props: { initialData?: Record<string, unknown> }) => null);
jest.mock("@/components/edit-profile-form", () => ({
  EditProfileForm: (props: { initialData?: Record<string, unknown> }) => mockForm(props),
}));

function renderModal(profile: Record<string, unknown>): Record<string, unknown> | undefined {
  mockForm.mockClear();
  render(
    <EditProfileModal
      open
      onOpenChange={() => {}}
      profile={profile as unknown as Profile}
      onProfileUpdated={() => {}}
    />,
  );
  return mockForm.mock.calls[0]?.[0].initialData;
}

describe("EditProfileModal home beach", () => {
  it("opens the picker on the saved home beach name", () => {
    const initialData = renderModal({ id: "user-1", home_beach_id: "beach-1", homeBeachName: "La Jolla Shores" });
    expect(initialData).toMatchObject({ home_beach_id: "beach-1", homeBeachName: "La Jolla Shores" });
  });

  it("reads the name from the joined beach when the flat name is absent", () => {
    const initialData = renderModal({ id: "user-1", home_beach_id: "beach-1", home_beach: { id: "beach-1", name: "Swami's" } });
    expect(initialData?.homeBeachName).toBe("Swami's");
  });

  it("leaves the picker empty when no home beach is saved", () => {
    const initialData = renderModal({ id: "user-1", home_beach_id: null });
    expect(initialData?.homeBeachName).toBeUndefined();
  });
});
