// Nem mentendő felület-állapot: aktív eszköz, kijelölés, falvastagság.

export const ui = {
  tool: 'select',        // 'select' | 'wall' | 'room' | 'door' | 'window' | 'furniture' | 'measure'
  measure: null,         // a Mérés eszköz utolsó mérése: { a, b } (világ-koordinátában, cm)
  selectedWallId: null,
  selectedRoomId: null,
  selectedObjectId: null,
  selectedFurnitureId: null,
  thickness: 10,         // cm – az új falak vastagsága
  wallGrow: 'auto',      // a kijelölt fal hosszának módosításakor melyik vég mozduljon ('auto'|'a'|'b')
  wallAlign: 'center',   // vastagság-váltáskor melyik falsík maradjon ('center'|'plus'|'minus')
  orthoOnly: false,      // csak derékszög (90/180/270°) engedélyezett rajzoláskor
  doorFlipHinge: false,  // az új ajtók zsanérja alapból melyik oldalon legyen
  doorFlipSide: false,   // az új ajtók nyitási iránya alapból melyik oldalra mutasson
  doorType: 'swing',     // az új ajtók fajtája: 'swing' | 'sliding' | 'opening'
  doorLeafCount: 1,      // az új ajtók alapból 1 vagy 2 szárnyúak legyenek
  doorNoLintel: false,   // az új ajtók fölött van-e fal (zuhanykabin üvegajtaja: nincs)
  windowType: 'openable', // az új ablakok fajtája: 'openable' | 'fix' (nem nyitható)
  windowSashCount: 1,    // az új ablakok alapból 1 vagy 2 szárnyúak legyenek
  windowFlipSide: false, // az új ablakok nyitási iránya alapból melyik oldalra mutasson
  doorWidth: 90,         // cm – az új ajtók szélessége
  doorHeight: 210,       // cm – az új ajtók magassága (a méretjelöléshez és a felület-becsléshez)
  windowWidth: 120,      // cm – az új ablakok szélessége
  windowHeight: 150,     // cm – az új ablakok magassága
  furnitureCategory: null,  // a bútor-palettában épp nyitva tartott kategória
  furniturePendingType: null, // a legközelebbi kattintásra elhelyezendő tárgy típusa (ui.tool==='furniture')
  // a rajz ki-/bekapcsolható elemei — a fa-szerkezetét ld. layers.js.
  // A bútor-tárgyak alapból rejtve vannak (a puszta alaprajz az alapnézet);
  // tárgy elhelyezésre választásakor maguktól bekapcsolnak (showFurnitureLayers).
  layerVisible: {
    szaniter: false, konyha: false, butor: false, epulet: true,
    dimChains: true, wallLengths: true, openingSizes: true,
    roomName: true, roomArea: true, roomHeight: true, furnitureLabels: true,
    grid: true, origin: true,
  },
  ghostLevelId: null,    // melyik másik szint falai látsszanak halványan a rajz mögött
  dragRunIds: [],        // egyben húzott falsor darabjai (kiemeléshez)
  dragging: false,       // aktív húzás alatt (ilyenkor a helyiség-nyomvonalak gyorsítótárból jönnek)
};
