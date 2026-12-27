/**
 * Learn's guides: short how-tos for the common tasks and the tool windows,
 * each a title, a short introduction, numbered steps, and optionally
 * reference sections -- a table (`rows`: [syntax, meaning], the syntax
 * shown as typed) or a list (`items`) -- and related guides (`related`).
 * Each tool window's ? opens its guide (floating-window.js `help`). Pure
 * data and search: help.js draws them. In the text, **Name** is a control
 * on screen, ``text`` something to type, and `key` a key. The tests hold
 * each guide to the program: its controls are in the editor's source, its
 * keys in the keymap, and its syntax tables render or calculate.
 */

const DOCS = 'https://github.com/ojarvin/mosfeteer/blob/main/docs/';

export const GUIDES = Object.freeze([
  {
    id: 'first-circuit',
    title: 'Draw a first circuit',
    intro: 'A drawing has parts and wires. Wires connect only at their ends and at junction dots. Two wires that cross do not connect.',
    steps: [
      'Click **New** in the toolbar. Type a name for the design, and then press `Enter` to save the design. The keys then go to the drawing.',
      'Press `i` to open the parts list. Type some letters of the part name, for example ``nmos`` or ``resistor``. Press `Enter`.',
      'Click the drawing to put the part there. To turn the part before you put it, press `r`.',
      'To put a different part, press `Esc` one time. The parts list opens again. Press `Esc` again to stop.',
      'To put or move a part outside the view, hold it near an edge of the drawing area. The view then moves slowly in that direction.',
      'Press `w`. Click a pin, and then click a different pin. A wire connects the two pins. You can also drag from a pin to start a wire.',
      'If the wire completes a cross-coupled pair with mirrored parts, the two wires become an X. To make them square again, undo one time.',
      'Use the same procedure to add a ``supply``, a ``ground``, an ``input`` port, and an ``output`` port. Connect them to the circuit with wires.',
      'Press `l`, type a net name, and press `Enter`. Click a wire to give that name to its net. Press `Esc` to stop.',
      'Press `Ctrl/Cmd+S` to save the design.',
    ],
    keywords: 'place insert part component wire connect pin net label name start begin new schematic',
    tutorial: 'ota',
  },
  {
    id: 'save-open',
    title: 'Save and open designs',
    intro: 'Each design is one .json file in the workspace folder. The file contains the drawing and the data that you save with it, for example the notes, the timing diagram, and the save history.',
    steps: [
      'Type a name in the name field at the top left. Press `Enter` to save the new design.',
      'Press `Ctrl/Cmd+S` to save your changes. A dot after the name shows that the design has changes that are not saved.',
      'To save a copy with a different name or in a different folder, press `Ctrl/Cmd+Shift+S`.',
      'To select the folder for your designs, open **More** in the toolbar and choose **Workspace folder…**. In the browser-only version, this item is **Open folder…**.',
      'To open a design, select it in the list next to the name. To open a file from a different folder, press `Ctrl/Cmd+O`.',
      'Press `Shift+Y` to see the earlier saves. To make the drawing the same as an earlier save, click **Restore** on that save.',
    ],
    keywords: 'file folder workspace json load history undo restore rename copy',
    doc: 'notes-and-history.md',
  },
  {
    id: 'touch',
    title: 'Use a phone or a tablet',
    intro: 'A finger or a pen does the same work as the mouse. The touch bar at the bottom of the drawing has the actions that usually need a key.',
    steps: [
      'Move two fingers to move the view. Move them apart or together to zoom.',
      'Tap an object to select it. Then drag it to move it. A drag on an object that is not selected moves the view. A wire and a pin take a drag immediately.',
      'Double-tap a part or a text to edit its name, value, or text. Double-tap a different object to open its menu.',
      'To open the menu of the selected object, tap **More** on the touch bar.',
      'Double-tap an empty area to open the parts list. To filter the list, tap its text field and type.',
      'To select a whole net, double-tap one of its wires and tap **Select whole net**.',
      'Hold a finger on an object or on the paper to open the ring. Slide to an item and let go. You can also let go first and then tap an item.',
      'To open the items below an item, slide past it. To go back, tap the center.',
      'To put a part, drag until the part is at the correct place, and then let go. Tap **Cancel** to stop.',
      'A part that you place, copy, or move shows above your finger. It lands there when you lift the finger.',
      'To turn a part that you drag, twist with a second finger. The part stays above the first finger. Move the second finger nearer or farther to zoom.',
      'To flip a part that you drag, tap with a second finger. A tap at its left or right side flips it left to right. A tap above or below flips it top to bottom.',
      'To draw a wire, tap **Wire** and drag from one pin to a different pin.',
      'During a wire, tap **Turn the corner** or **Remove the last point** in the touch bar to change its path.',
      'To draw an arrow, a line, or a wire with free ends, tap each point and then tap **Finish**. It ends at the last point that you tapped.',
      'To select more than one object, hold a finger on one object. Tap the other objects with a second finger.',
      'To select with a box, tap an empty area. Immediately put the finger down again and drag.',
      'To select many objects with one finger, tap **Tools** and then **Select more**. Then tap the objects, or drag a box. Tap **Select more** again to stop.',
      'To remove all net highlights, tap **Tools** and **Highlight**. Then tap **Remove all highlights** in the touch bar.',
      'To take back a change, tap the drawing with two fingers, or tap **Undo** in the toolbar. To do it again, tap with three fingers.',
      'To see all of the drawing, tap **Fit** at the bottom right.',
      'To zoom to the objects that you selected, tap **Fit**. Tap it again to see all of the drawing.',
      'To make a subscript or a superscript, tap **x₂** or **x²** next to the text field and type. Tap it again to go back to normal text. If you select text first, the button changes that text.',
      'To use a different wire shape or annotation, tap the tool and then tap it again. You can also hold the tool. Tap a different place to close the list.',
      'In the Atlas, double-tap a design to open it. Hold a design to open its ring.',
      'To see the name of a button, hold it. To open the menu of a beat or of a row in a list, hold it.',
      'In a plot or a reference window, two fingers also move the view and zoom. Double-tap to see it all. Tap a plot to read its values.',
      'If a window has more content below, its bottom edge fades. Drag up to see it, also from a plot.',
      'The tools are in a row at the bottom of the screen. Tap **Tools** to move, copy, align, or delete objects.',
      'The touch bar shows above the tools when you select an object.',
      'To add a part, tap **Insert**. Tap a category to go to its parts. The parts that you used last are at the top.',
      'The menu at the top right has Save, Settings, and Help. Tap a group in it, such as **Windows and beats**, to see more.',
      'A window opens as a sheet above the tools. Drag its title bar up or down to change its height.',
      'Tap the title bar of a sheet to fold it. Tap it again to open it. The last window that you opened shows.',
      'With two or more windows open, tabs show above the sheet. Tap a tab to show its window.',
      'Turn the phone or the tablet on its side to put the tools at the left edge. Windows then open at the right edge.',
      'A loupe above your finger shows the end of a wire larger as you draw it.',
    ],
    keywords: 'iphone phone android small screen landscape loupe magnifier ipad tablet touch finger pen pencil stylus pinch zoom pan tap hold select more rotate mirror flip twist subscript superscript',
  },
  {
    id: 'ring',
    title: 'Use the ring of actions',
    intro: 'The ring shows around the pointer and has the actions for the object below it. Each action stays at its place, so you can learn the direction.',
    steps: [
      'Hold the right mouse button on an object or on the paper. With touch, hold a finger there.',
      'Move to an item and let go. To close the ring with no action, let go in the center.',
      'An arrow on an item shows that it has more items. To open them, move past the item, or stay on it.',
      'One movement opens one ring. To go one ring further, turn to an item, or stop and move again.',
      'To go back one ring, stay in the center. To go back again, move out to an item first.',
      'You can also let go on such an item. Then the ring stays open for a click.',
      'On the paper, the ring adds parts. It shows circuit parts, blocks, or gates, as the drawing has. **More** has the others.',
      'On a part, the ring turns, copies, moves, and deletes it. **Change type** has all types that it can become.',
      'If you select more than one part first, the ring acts on all of them.',
      'On a wire or a connected pin, the ring names or highlights the net. It also deletes the wire run or disconnects the pin.',
      'On a pin with no connection, the ring adds a supply, a ground, a port, a stub, or a wire.',
      'On a text, a box, a line, or a plot, the ring changes its look or its settings.',
      'Drag a wire from a pin and let go in empty space. Then click the part to connect, or type its name.',
      'When a part follows the mouse, hold the right button to turn it, flip it, or change its type.',
      'In the Atlas, hold the right button on a design to open, copy, or rename it.',
    ],
    keywords: 'radial marking pie menu right hold flick gesture context swap',
    doc: 'editor.md',
  },
  {
    id: 'app',
    title: 'Use Mosfeteer as an app on an iPad',
    intro: 'Safari cannot write to a folder of the iPad. The web version keeps your designs in its own storage on the device. Nothing goes to a server.',
    steps: [
      'Open the web version in Safari. Tap Share, then Add to Home Screen. Open Mosfeteer from the Home Screen.',
      'The app has a storage of its own. It does not see designs that you saved in Safari.',
      'Give a design a name. To save it, tap the save icon at the top. An orange dot on the icon shows that there are unsaved changes. The Atlas shows all the designs in the app.',
      'When you open a different design, the app asks if you want to save or discard your changes.',
      'The app also opens without a network. When a new version is ready, a message shows. Tap **Update** to use it.',
      'A PDF from the app has a picture for each page. For a PDF with text that you can select, use Safari or a computer.',
      'To copy a design out of the app, open **More**, tap **Files and history**, and tap **Copy to Files…**. Then select a place, for example iCloud Drive.',
      'To copy all designs, tap **Back up all designs…** in the same group. If you delete the app, its designs are deleted too.',
      'To get designs from a different device, open **More** and tap **Open…**. Select one or more files. The app keeps a copy of each file.',
    ],
    keywords: 'ipad tablet safari firefox home screen app offline storage save backup files icloud share',
  },
  {
    id: 'sizes-values',
    title: 'Set transistor sizes and part values',
    intro: 'A transistor can have a size. A passive part or a source can have a value. You can show sizes and values on the drawing or in a parts table.',
    steps: [
      'Select a part. The side panel shows the part under **Selection**. If the side panel is hidden, press `Shift+P`.',
      'Type a size in the **Size** field, for example ``2u/180n x4``. For a different part, type a value in the **Value** field, for example ``10k``. Then press `Enter`.',
      'A value that is not a number is a symbol. In a symbol, ``_`` makes the remaining letters of the word a subscript. For example, ``FSR_DPS`` shows DPS as a subscript. To make only D a subscript, type ``FSR_{D}PS``.',
      'Press `Shift+Z` to open the sizing window. This window shows all parts in one table. Type in its cells as in a spreadsheet.',
      'To show a size or a value on the drawing, right-click the part. Choose **Sizing** or **Value**, and then choose **Below the name**.',
      'To put a parts table on the drawing, click **Annotate** in the sizing window.',
      'To open the sizing window again, double-click the parts table on the drawing. The window opens at the part of the row that you clicked.',
    ],
    keywords: 'width length w/l multiplier resistance capacitance sizing table spreadsheet',
  },
  {
    id: 'small-signal',
    title: 'Run a small-signal analysis',
    intro: 'The small-signal analysis finds the symbolic transfer function and the impedances of a transistor circuit. The analysis uses the supplies and the grounds as AC ground. You do not have to add parts for this.',
    steps: [
      'Draw the circuit. Put an input port on the input and an output port on the output. You can also give a name to the input net and to the output net.',
      'Click **Analysis** in the toolbar, or press `Shift+S`. If the window shows a different mode, choose **Circuit** at the top of the window.',
      'Select the **Input node** and the **Output node** in their lists. You can also click **Pick** next to a list, and then click a wire.',
      'If a bias net must be AC ground, type its name in **AC grounds**.',
      'Click **Derive**. The equations show on the **Equations** tab.',
      'A large circuit can take some minutes. The window shows the time and the steps. To stop, click **Stop**.',
      'To select other transfer functions, noise, or model simplifications, open **Options**. Then click **Derive** again.',
      'Click **Plots** to see the Bode plot. Set the numbers for the plot under **Values**.',
      'To plot the loop gain, type the point where the loop breaks under **Options**, for example ``M1.g``. Click **Derive**. The graph then shows the loop gain, not the voltage gain.',
      'To show the plot in hertz, type the values of one g and one C under **Units**. An example is ``100u`` and ``1p``.',
    ],
    keywords: 'gain transfer function impedance bode frequency response pole zero noise ac mna symbolic equation derive loop gain phase margin hertz units',
    doc: 'symbolic-analysis.md',
  },
  {
    id: 'annotate',
    title: 'Put analysis results on the drawing',
    intro: 'A window does not change the drawing by itself. **Annotate** adds equations, plots, and tables to the drawing. When you annotate again, these items show the new results and stay in their positions.',
    steps: [
      'Derive a result in the analysis window.',
      'Click **Annotate…** at the bottom of the window. Choose the item to add, for example **Equations**, a Bode plot, or **Everything**.',
      'In the Plots window (`Shift+W`), click **Annotate** to add the plot that the window shows.',
      'Drag the figure to the position that you want.',
      'To move all figures back to their default positions next to the circuit, choose **Arrange figures** in the **More** menu.',
    ],
    sections: [
      {
        title: 'Tables of your own',
        items: [
          'To add an empty table, choose **Table…** in the **More** menu. Click where the top-left corner of the table must be. Then select the number of columns and rows.',
          'To change a table, double-click a cell. The table opens with the text cursor in that cell. It works as a table in the notes.',
          'You can also copy cells in a spreadsheet, lines of a CSV file, or a Markdown table, and press `Ctrl/Cmd+V` on the drawing. The table goes at the cursor.',
          'When you write a table, you can paste cells into it. The cells go below the row of the text cursor. Cells that you paste into an empty table fill the table.',
          'Type each row of the table on one line, for example ``| a | b |``. The bar ``|`` separates the cells. The notes use the same table format.',
          'To write math in a cell, put the math between dollar signs, for example ``$V_{out}$``.',
          'Press `Enter` to start the next line. Press `Esc`, or click **Done**, to complete the table. The editor then aligns the columns.',
          'When you write a table, press `Alt+Shift+F` to align its columns. Press `Alt+Shift+Arrow` to move the column or the row of the text cursor.',
          'To insert, move, or delete a column or a row, click **Table…** when you write the table. You can also align a column there. Without opening the table, right-click a cell and choose **Table**.',
          'Each table is a figure with a name: ``T1``, ``T2``, and so on. To show it in the notes, write ``![[T1]]``, or right-click the table and choose **Add to notes**. A report shows the table with a number, "Table N".',
          'Some analyses annotate tables, for example a noise table or the table of a logic analysis. You can edit these tables in the same way. When you annotate again, the analysis writes the table again.',
        ],
      },
    ],
    keywords: 'figure plot equation table annotate bode graph place drawing custom own tabular paste csv spreadsheet excel markdown',
    doc: 'figures.md',
  },
  {
    id: 'signal-flow',
    title: 'Analyze a block diagram (signal flow)',
    intro: 'The signal-flow analysis finds the transfer functions of a block diagram. Each wire carries one signal. Blocks in s and blocks in z connect only through a sampler or a DAC.',
    steps: [
      'Press `i` and insert the blocks, for example **Transfer function H(s)**, **H(z)**, **Gain**, and **Sum junction**.',
      'Connect the blocks with wires. Put an input port on each input and an output port on the output.',
      'The analysis does not read a ``block`` part. Use it only in a diagram that you do not analyze.',
      'A wire between ``block`` parts gets an arrowhead in the direction that you draw the wire. To change it, right-click the wire and click the arrowhead buttons, for example for two directions.',
      'To type the transfer function or the gain of a block, double-click the block. An example is ``1/s``.',
      'To make an input of a sum junction negative, right-click the junction and choose **Input polarity**.',
      'You can also hold the right button on the junction and choose **Signs** in the ring. On a touch screen, hold a finger on it.',
      'For a fixed value, insert a **Constant**. On a multiply junction it is a gain. On a sum junction it adds an offset.',
      'Press `Shift+S`. Choose **Signal flow** at the top of the window.',
      'Select the **Output**. Set each source to **Input**, **Zero**, or **Constant**. Then click **Derive**.',
      'Click **Plots** to see the responses. The **Time** and **Spectrum** views simulate the diagram with a test sine into the input port.',
      'A filter with only **H(s)** blocks needs no sampler. Its frequencies are in hertz: type ``1.5M`` for 1.5 MHz.',
      'To see the frequency response in hertz, click **Hz** above the graph. The results show the natural frequency and the Q of each pole pair.',
      'For a continuous-time delta-sigma modulator, click **Past fₛ** above the graph. The graph then shows the signals that alias into the band.',
      'To add the limits of a real circuit, open **Circuit limits** in the analysis window. Set the clock jitter and the level that each integrator clips at. Only the simulations use them.',
      'To see the effect of a limit, type a coefficient name in its field, for example ``j``. Then sweep that coefficient in the **Sweep** view.',
      'For circuit noise, insert a **Dither** source, right-click it, and choose **Dither shape**, then **Gaussian**.',
    ],
    keywords: 'continuous time filter biquad hertz q pole pair alias jitter noise clip saturation limit block diagram signal flow loop delta sigma modulator ntf stf transfer function sampler quantizer gain sum constant offset integrator downsampler upsampler decimation interpolation multirate',
    tutorial: 'sdm',
    doc: 'signal-flow-analysis.md',
  },
  {
    id: 'phases',
    title: 'Give switches their phases',
    intro: 'The label of a switch is the name of its phase. The phase is the clock signal that closes the switch. All switches with the same phase open and close together.',
    steps: [
      'Select the switches that have the same phase. To add a switch to the selection, hold Shift and click the switch.',
      'Right-click one of the switches. Choose **Phase**, and then choose **New phase…**.',
      'Type the name of the phase, for example ``$\\varphi_1$``. Then press `Enter`.',
      'Give the other switches their phases in the same way. The **Phase** menu shows the phases that are in use.',
      'To open or close all switches of a phase, select one of the switches and press `s`.',
    ],
    keywords: 'switch phase clock phi switched capacitor label open closed',
    tutorial: 'switched-cap',
    doc: 'beats.md',
  },
  {
    id: 'timing',
    title: 'Draw a timing diagram',
    intro: 'The timing diagram shows which phases are high in each time slot. The switched-capacitor analysis and **Make beats** use the diagram as the clock. You can also use a diagram without switches, for example for a clock or an enable signal.',
    steps: [
      'Click **Timing** in the toolbar, or press `Shift+K`. The editor shows one row for each switch phase.',
      'Click a slot to make it high or low. To add a slot, click **+** next to **Slots**.',
      'To go to a slot and keep its value, use the arrows below the grid. Then set the slot to **Low** or **High**. An analog or bus row has a field for the value.',
      'To keep a gap between two phases, tick that pair under **Non-overlap**.',
      'To add a row that is not a switch phase, type its name in **Signals**. Then click the add button next to the field.',
      'To give a signal a new name, click its name and then **Rename**. A switch phase gets its name from its switches.',
      'To draw a row in a color, click the swatch next to its name. The name and the wave get the color.',
      'To draw an arrow, a mark, or a span in a color, click its swatch in the **Annotations** list. Its lines and its text get the color.',
      'Click **Annotate** to draw the diagram below the drawing. After this, each change also changes the diagram on the drawing.',
    ],
    keywords: 'timing diagram clock waveform wave slot non-overlap phase signal rename color',
    tutorial: 'switched-cap',
    doc: 'beats.md',
  },
  {
    id: 'beats',
    title: 'Make beats and present them',
    intro: 'Beats are the steps of a figure that grows during a talk. Each beat shows, dims, or hides parts, and sets the switches. **Make beats** makes one beat for each clock state.',
    steps: [
      'Give the switches their phases.',
      'Click **Make beats** in the timing editor. If you do not have a timing diagram, choose **Make beats from phases** in the **More** menu.',
      'Press `Shift+B` to open the beats window. Click a beat to show it.',
      'Press `Alt+→` to go to the next beat, and `Alt+←` to go to the previous beat. Open switches show as open. The parts that they disconnect are dim.',
      'To add a beat yourself, click **Add** or press `+`.',
      'To change parts from that beat on, select the parts. Then click **Show**, **Dim**, or **Hide** in the beats window. The keys are `h` to hide and `Shift+H` to dim.',
      'To open or close the selected switches, click the button next to them, or press `s`.',
      'To rename, move, merge, or delete the beat, click the button with three dots.',
      'To show the beats on the full screen, click **Present** or press `Shift+F5`. Click or swipe to step. Move the mouse or tap to see the controls.',
    ],
    keywords: 'beats slides presentation present talk step animation build',
    tutorial: 'switched-cap',
    doc: 'beats.md',
  },
  {
    id: 'switched-cap',
    title: 'Analyze a switched-capacitor circuit',
    intro: 'The switched-capacitor analysis finds the exact H(z) of a circuit with switches, capacitors, and op-amps. It uses the clock from the timing diagram. If there is no timing diagram, it uses the beats.',
    steps: [
      'Draw the circuit. Put ports on the input and on the output.',
      'Give the switches their phases. Then draw the clock in the timing diagram.',
      'Press `Shift+S`. The window opens in **Switched-cap** mode. If it does not, choose **Switched-cap** at the top of the window.',
      'Make sure that the **Input**, the **Output**, and **Read at** are correct. Then click **Derive**.',
      'To add the switch noise, tick **kT/C noise with each Derive** under **Noise**.',
      'To give an op-amp a finite gain, right-click the op-amp. Choose **Small-signal attributes → Opamp model**.',
    ],
    keywords: 'switched capacitor sc integrator h(z) z-domain charge ktc noise clock',
    tutorial: 'switched-cap',
    doc: 'switched-cap-analysis.md',
  },
  {
    id: 'logic',
    title: 'Analyze a logic circuit',
    intro: 'The logic analysis shows the truth table of a drawing of gates. It also shows each output as a minimized sum of products. For flip-flops or latches, it shows a state table.',
    steps: [
      'Draw the gates. Put input ports on the inputs and output ports on the outputs.',
      'Press `Shift+S`. For a drawing of logic parts, the window opens in **Logic** mode.',
      'Click **Derive** to see the truth table and the equations.',
      'To put the results on the drawing, click **Annotate…**. Then choose **Table** or **Equations**.',
      'To make gates from a truth table, choose **Synthesis**. Fill in the truth table, and then click **Draw**.',
    ],
    keywords: 'logic gate digital truth table boolean flip-flop latch state synthesis and or nand',
    doc: 'logic-analysis.md',
  },
  {
    id: 'export',
    title: 'Export a figure',
    intro: 'Export saves the drawing as SVG, PDF, or PNG. The frame fits the items on the drawing. A page guide sets the text size for a paper.',
    steps: [
      'Open **More** in the toolbar and choose **Export…**, or press `Ctrl/Cmd+E`.',
      'Select the folder and type a file name.',
      'Select the formats: **SVG**, **PDF**, or **PNG**.',
      'Under **Page guide**, select a size, for example **IEEE single column**.',
      'Under **Content**, select the full drawing, the selection only, or one beat.',
      'Click **Export**.',
      'To draw a small arc where a horizontal wire crosses a different wire, switch on **Wire hops** in **Settings**. The arcs show on the canvas and in the exports.',
      'To paste the drawing into a different application, press `Ctrl/Cmd+Shift+C`. This copies the selection as an image. If nothing is selected, it copies the full drawing.',
    ],
    keywords: 'export svg pdf png image picture paper figure copy clipboard ieee',
  },
  {
    id: 'link',
    title: 'Link a part to another design',
    intro: 'A part can have a link to a different design. For example, an op-amp symbol can link to its transistor schematic. The link does not add connections.',
    steps: [
      'Save the two designs in the same workspace folder.',
      'Right-click the part and choose **Link to design**. Then select the design in the list.',
      'To show the linked design next to the drawing, select the part and press `o`.',
      'Press `Alt+↓` to open the linked design. Press `Alt+↑` to go back.',
      'If other designs link to the open design, the toolbar shows an icon before its name. Click the icon to see these designs and to open one.',
    ],
    keywords: 'link hierarchy subcircuit linked design open dive',
    doc: 'hierarchy.md',
  },
  {
    id: 'atlas',
    title: 'Browse designs in the Atlas',
    intro: 'The Atlas shows all designs of the workspace next to each other at their real size. Linked designs are near each other.',
    steps: [
      'Click **Atlas** in the toolbar, or press `Shift+Backspace`.',
      'Drag or scroll to move the view. To see all designs, press `f` or click the button at the bottom right.',
      'To find parts, nets, text, or #tags in all designs, press `/` and type the text.',
      'Click a design to select it. To open the design, double-click it or press `Enter`.',
      'To show or hide the links of the selected design, press `l` or click **Atlas links** in **Settings**.',
      'Press `Shift+Backspace` again to go back to the drawing.',
    ],
    keywords: 'atlas workspace overview browse search find designs tags',
    doc: 'atlas.md',
  },
  {
    id: 'notes',
    title: 'Write notes',
    intro: 'Each design has notes in Markdown, and the design file keeps them. The notes can refer to parts and nets, link to other designs, and contain math. The notes are also the text of the report.',
    steps: [
      'Press `Shift+N`, or click **Notes** in the toolbar.',
      'To write, click **Edit** or double-click the text that you want to change. Press `Esc` to see the formatted notes.',
      'Type ``@`` to see a list of the parts and nets. Type ``[[`` to see a list of the designs and figures. Press `Enter` to add the selected item.',
      'When this list is open, you can also click a part or a net on the drawing to add it.',
      'To write about a part or a net, right-click it and choose **Add to notes**. This adds a line with its name.',
      'To keep a picture with the design, paste the picture into the notes. An example is a screenshot.',
      'To add an empty table, click **Table…** when you write. Then select the number of columns and rows.',
      'To change a table, put the text cursor in the table and click **Table…**. Click **Format** to align the columns. You can also insert, move, or delete a column or a row. Cells that you paste into the table go below the row of the text cursor.',
      'You can paste cells from a spreadsheet or lines from a CSV file. Choose **Table** to add them as a table. Choose **Text** to keep them as text.',
      'Click **Check** to see a list of things to look at in the notes. Click a line in the list to go to its place.',
      'Click **Copy** to copy the notes to the clipboard as plain Markdown.',
      'To find text in the notes, press `Ctrl/Cmd+F`. Press `Enter` to go to the next match. Press `Esc` to close the find bar.',
    ],
    sections: [
      {
        title: 'Text',
        rows: [
          ['# Title', 'A heading. Use ## and ### for the sections below it.'],
          ['Author: Ada Lovelace', 'The authors of the notes, on the line below the # title. Put commas between the names.'],
          ['**bold**  *italic*  ~~struck~~', 'Bold text, italic text, and text with a line through it.'],
          ['`code`', 'Code. The notes show it as you type it. To make a block of code, put three backticks on a line before and after the block.'],
          ['- item   1. item', 'A list. To make a sublist, indent a line with two spaces.'],
          ['- [ ] task   - [x] done', 'A task list.'],
          ['> text', 'A quote.'],
          ['| a | b |\n|---|---|\n| 1 | 2 |', 'A table. Write a header row, then a line of dashes, then one row on each line. A colon in the dashes aligns the column: :-- left, :-: center, --: right. Write \\| for a bar in a cell. A line of dashes between rows draws a rule. A row with one cell goes across the table.'],
          ['| a | b |\n|---|---|\n| 1 | 2 |\nTable: Caption. {#gains}', 'A table with a caption on the line below or above it. An empty line between them separates the caption from the table. The name ``{#gains}`` does not show. The report gives it a number, "Table N", in the same sequence as the tables of the drawing. Write [[#gains]] to refer to it.'],
          ['---', 'A line across the page.'],
          ['[text](https://...)', 'A link to a web page.'],
          ['$V_{out} = g_m R$', 'Math in a line of text. Write the math in TeX, as in the labels. For a dollar sign in the text, write \\$.'],
          ['$$ ... $$', 'Math on a separate line.'],
        ],
      },
      {
        title: 'References',
        rows: [
          ['@M1   @V_{out}', 'A part or a net of the design. Put the pointer on it to highlight it on the drawing. Click it to select it.'],
          ['@{a long name}', 'A part or a net with spaces in its name.'],
          ['@M1.W   @M1.size   @R1.value', 'The size or the value of a part. It changes when you change the part. A transistor has size, W, L, and m. A passive part or a source has value.'],
          ['[[amp]]', 'A link to the design amp. Click the link to open amp.'],
          ['![](picture:1)', 'A pasted picture. The text in the brackets is its caption. The notes keep 64 pictures at most.'],
        ],
      },
      {
        title: 'What Check finds',
        items: [
          'Lines of the outline that you did not replace with text.',
          'Names of parts, nets, figures, pictures, and designs that do not exist.',
          'A table caption that does not touch a table, and a table row with too many cells.',
          'Math commands that the editor does not know.',
          'Figures on the drawing that the notes do not show. Click **Add** to put one in its section.',
          'Parts that the notes do not mention. Ports, supplies, and grounds are not in this list.',
          'Drag the top edge of the list to change its height. Double-click the edge to go back to the usual height.',
          'The check does not change the notes. Without it, the editor does not tell you about these items.',
        ],
      },
      {
        title: 'Keys when you write',
        rows: [
          ['Tab   Shift+Tab', 'Increase or decrease the indent of the selected lines.'],
          ['Alt+Shift+F', 'Align the columns of the table that contains the text cursor.'],
          ['Alt+Shift+← →', 'Move the column of the text cursor to the left or to the right.'],
          ['Alt+Shift+↑ ↓', 'Move the row of the text cursor up or down.'],
          ['Esc   Ctrl/Cmd+Enter', 'Stop writing and show the formatted notes.'],
        ],
      },
      {
        title: 'Good to know',
        items: [
          'Math uses TeX, as in the labels. The **Math** tab of Learn shows the TeX that you can use.',
          'When you rename a part or a net, its mentions change too. A mention of an item that does not exist has a line through it.',
          'Each pause when you type makes one undo step.',
          'The editor does not draw or export the notes with the figure.',
        ],
      },
    ],
    related: ['report', 'ai'],
    keywords: 'notes check markdown text write mention link math tex picture screenshot syntax table column row align format',
    doc: 'notes-and-history.md',
  },
  {
    id: 'ai',
    title: 'Draw and write with an AI',
    intro: 'An AI chat can draw or change the circuit, and write or correct the notes. The editor makes a prompt that you copy into the chat, and reads the answer that you paste back. The editor sends nothing itself.',
    steps: [
      'Click **More**, then **Copy for AI…**. In the notes window, you can also click **AI…**.',
      'Click **Drawing** to draw or change the circuit. Click **Notes** to write the notes.',
      'Type what the AI must do, for example ``A differential pair with a current-mirror load``.',
      'Click **Copy prompt**. Paste the prompt into an AI chat.',
      'Copy the answer from the chat. Paste it into the **Answer** field.',
      'Look at the drawing or at the changes. To leave a change to the notes out, clear its check box.',
      'Click **Apply**. One undo takes all the changes back.',
    ],
    sections: [
      {
        title: 'Drawing',
        items: [
          'The answer is a script of editor commands, the same commands as the command line. It can also have new notes.',
          'The AI selects the place of each part. The editor does not move the parts or change the routes of the script.',
          'The prompt contains the part types with their pins, the rules of a good drawing, and the commands that draw.',
          'To get notes, a timing diagram, beats, a plot, or logic gates from a truth table, name them in the request. The prompt then also contains their syntax.',
          'For a block diagram, the prompt tells the AI how to set the coefficient of a gain and the sign of an input.',
          'For a system diagram, the prompt tells the AI how to set the size and the arrowheads of the blocks.',
          'The AI puts blocks and gates beside each other, and the editor calculates their places.',
          'If the design has parts, the prompt also contains the place of each part, pin, and wire.',
          'The editor tries the script on a copy first. If a command fails, the editor applies nothing and shows the line.',
          'The editor also lists new problems that the Design Check finds in the drawing.',
          'It also lists what makes the drawing hard to read, for example a wire through a name, or two parts that are almost in line.',
          'For a transistor circuit, the AI writes a list of the connections. The editor compares this list with the drawing.',
          'Commands that read or write files are not available to the AI.',
        ],
      },
      {
        title: 'Notes',
        items: [
          'The prompt contains the notes, the syntax that the notes use, and the list that **Check** makes.',
          'It contains the netlist: the parts with their types, sizes, and values, and the pins on each net.',
          'It contains the figures, with the text of the tables and equations. It does not contain pictures or the data of plots.',
          'To show the drawing to the AI, close the dialog and press `Ctrl/Cmd+Shift+C`. Paste the image into the same chat.',
          'The editor lists names that do not exist, and figures and pictures that the answer left out.',
        ],
      },
      {
        title: 'An AI with a browser',
        items: [
          'Some AI tools can control a web browser. For a new drawing, the prompt tells such an AI to test its script on the public page of the editor.',
          'The page tests the script on an empty drawing. It does not change or save a design.',
          'The AI gets the list of problems and sees the drawing. It then corrects the script before it answers.',
          'A chat without a browser ignores this part of the prompt.',
        ],
      },
      {
        title: 'What the editor checks',
        items: [
          'The answer must have its first and last mark lines. Without them the answer is not complete, and the editor does not apply it.',
          'The editor tells you if the design changed after you copied the prompt, or if the answer is for a different design.',
          'To tell the AI about the problems, click **Copy problems**. Paste the message into the same chat.',
          'The editor cannot know if the circuit or the text is correct. Examine it before you use it.',
          'The AI service gets all of the prompt. Do not paste the prompt into a chat that must not have the design.',
        ],
      },
    ],
    related: ['notes', 'report'],
    keywords: 'ai chat llm claude chatgpt assistant prompt draw circuit script commands write notes answer diff changes',
    doc: 'notes-and-history.md',
  },
  {
    id: 'report',
    title: 'Make a report',
    intro: 'A report shows the notes as a printable document, with numbered figures from the drawing. A design can include the notes of other designs as sections. For example, a block diagram and its blocks can make one document.',
    steps: [
      'In empty notes, click **Outline**. This adds a heading, an author line, a list of contents, and a figure for each part of the drawing.',
      'To add a figure, put it on a separate line, for example ``![[circuit|The amplifier.]]``. Type ``![[`` to see the figures that you can add.',
      'When the list of figures is open, you can also click a figure on the drawing to add it.',
      'To add a figure, a table, or a design from a list, click **Insert…** when you write. Then select it.',
      'Insert puts the figure on a separate line and selects its caption. Type to replace the caption.',
      'You can also right-click a plot, a table, a named picture, or a beat, and choose **Add to notes**.',
      'To add all the figures that the notes do not show, click **Insert…**. Then click the line with the missing figures.',
      'To include the notes of a design as a section, put its name on a separate line, for example ``![[amp]]``.',
      'To make the PDF and the HTML, click **Report…** in the notes window. You can also choose **Report** in the export dialog.',
    ],
    sections: [
      {
        title: 'Where Add to notes puts a figure',
        items: [
          'The figure goes after the last figure of the same kind in the notes.',
          'If there is none, the figure goes in the section that **Outline** makes for that kind: Circuit, Operation, Analysis, Sizing, Tables, or Blocks.',
          'If the notes do not have that section, the editor adds its heading at the end.',
          'The editor does not change your text. One undo removes the figure.',
          'If the notes show the figure already, the menu has **Show in notes**.',
        ],
      },
      {
        title: 'Figures and references',
        rows: [
          ['![[circuit|Caption.]]', 'The drawing without the figures that the tools added. The caption is optional.'],
          ['![[drawing]]', 'The full drawing.'],
          ['![[beat 2]]', 'The circuit as beat 2 shows it. If there is a timing diagram on the drawing, the figure includes it. The figure follows the beat when you move it.'],
          ['![[F2]]   ![[timing]]', 'One annotated figure, for example a plot, a small-signal model, or the timing diagram.'],
          ['![[T1]]', 'One table, for example annotated equations, a noise table, a truth table, a parts table, or your own table. The report gives it a number, "Table N", and puts its caption above it.'],
          ['![[scope]]', 'A picture on the drawing, by its name. To give a name to a picture, double-click the picture. The notes follow a new name.'],
          ['[[#F2]]   [[#T1]]', 'Shows "Fig. N" or "Table N", with a link to that figure or table.'],
          ['[^https://...|Title]', 'A citation. The report numbers the citations [1], [2], and so on. It lists them under References at the end.'],
          ['[^doi:10.1000/xyz]', 'A citation by DOI.'],
          ['[TOC]', 'The list of contents, with numbered headings.'],
        ],
      },
      {
        title: 'Designs inside designs',
        items: [
          'The line ``![[amp]]`` adds the notes of amp as a section at that position. The headings of amp go one level below the heading above the line.',
          'The figures of the section continue the numbers of the report. Its citations go into the one list of references.',
          'Each design is in the report one time, at the first line that includes it. A second include shows "See amp", with a link to that section.',
          'An included design can include other designs. The sections then have the same levels as the designs.',
          'If a design has no notes, the report shows its circuit. If the notes add no figure, the report shows the full drawing at the top.',
          'If an included design has a different author, the report shows that author below its heading.',
          'When you rename a design, the lines that include it change too.',
        ],
      },
      {
        title: 'Size and layout',
        items: [
          'The report looks like a LaTeX article. The title and the authors are at the top center. The sections have numbers, and the paragraphs are justified.',
          'The figures have the width of the page guide, and their text has the text size of the guide. Without a page guide, the report uses the A4 width.',
          'Tables have their own numbers, different from the figures. A table uses the font of the report, with its caption above it.',
          'A table has rules above it, below its heading row, and below it. Annotated equations are also a table, without a heading row.',
          'If an equation is too long for the page, the report breaks it into lines at a sign between two terms. The next lines start below the right side.',
          'A single term that is wider than the page continues past the edge of the text.',
          'A table in the notes with a caption line has a number in the same sequence as the tables of the drawing.',
          'The box of a plot is four fifths of the page guide width, at the center. A long legend can continue past the box to the edge of the text.',
          'A caption on one line is at the center. A longer caption is a justified paragraph.',
          'To see a completed report, open Learn → Tutorial → **Report example**.',
        ],
      },
    ],
    related: ['notes', 'export'],
    keywords: 'report pdf html document figure caption citation reference toc contents section embed include nested outline',
    doc: 'notes-and-history.md',
  },
  {
    id: 'history',
    title: 'Go back to an earlier save',
    intro: 'The design file keeps the drawing as it was at its last ten saves. To keep a save permanently, pin it as a checkpoint.',
    steps: [
      'Press `Shift+Y`, or choose **History** in the **More** menu.',
      'To see an entry next to the drawing, click **View** on the entry.',
      'To make the drawing the same as that entry, click **Restore**. To cancel the restore, use undo.',
      'To keep an entry with a name, click **⋯** on the entry. Then choose **Pin as checkpoint**.',
      'To pin the drawing as it is now, click **Checkpoint…**.',
    ],
    sections: [
      {
        title: 'Good to know',
        items: [
          'Only **Save** adds an entry. A restore adds no entry, because the entry already contains that drawing.',
          'The entry that the file contains now has the mark **current version**.',
          'A different program can change the file, for example an AI agent. Then the entry before that change has the mark **before outside edit**. To cancel the change, restore that entry.',
          'The history moves with the file. **Remove save points** removes the history, but not the checkpoints.',
        ],
      },
    ],
    related: ['save-open'],
    keywords: 'history save point checkpoint restore undo version earlier revert pin',
    doc: 'notes-and-history.md',
  },
  {
    id: 'calculator',
    title: 'Use the calculator',
    intro: 'The calculator calculates one line at a time. It accepts SI suffixes and named values. The design file keeps the results.',
    steps: [
      'Press `Shift+E` to show the calculator.',
      'Type a line, for example ``20*log(123)`` or ``1/(2pi*10k*1n)``. Then press `Enter`.',
      'To give a name to a value, type ``R = 10k``. You can then use the name in the next lines.',
      'Press `Up` and `Down` to go through the earlier lines. To put a result into the line, click the result.',
      'To remove the results and the names, type ``clear`` or click **Clear**.',
    ],
    sections: [
      {
        title: 'What it reads',
        rows: [
          ['4.7k  10u  2p  1.5meg', 'SI suffixes: f p n u m k meg M G T.'],
          ['+ - * / ^', 'Arithmetic. ^ is a power. 2pi and 3(4+5) are multiplications.'],
          ['5%   10 % 3', 'A percent after a number. A remainder between two numbers.'],
          ['log  ln  log2  exp  sqrt', 'Logarithms and roots. log has the base 10, and ln is the natural logarithm.'],
          ['sin  cos  atan2  sinh', 'Trigonometric functions, in radians.'],
          ['db(x)  undb(x)', 'Decibels, 20 log10 |x|, and the inverse.'],
          ['min  max  abs  round  hypot', 'Also floor, ceil, sign, and n!.'],
          ['pi  e  ans', 'Constants. ans is the last result.'],
        ],
      },
    ],
    keywords: 'calculator calculate arithmetic math number si unit formula db',
  },
  {
    id: 'plots',
    title: 'Look into plots',
    intro: 'The Plots window shows the analysis results as graphs. For a circuit, it shows Bode plots. For a block diagram, it shows responses, steps, and swings.',
    steps: [
      'Click **Derive** in the analysis window. You can also press `Shift+W` to show the Plots window.',
      'Drag to move the view. To zoom in, right-drag a box. To zoom out one step, right-click.',
      'To read a value, put the pointer on a curve.',
      'To see the full plot again, double-click or click **Fit**.',
      'To put the plot on the drawing, click **Annotate**.',
    ],
    sections: [
      {
        title: 'Zoom keys',
        rows: [
          ['Ctrl/Cmd+wheel', 'Zoom at the pointer. Add Shift to zoom only x, or Alt to zoom only y.'],
          ['Right-drag flat', 'A flat box zooms only x. A tall box zooms only y.'],
        ],
      },
      {
        title: 'Good to know',
        items: [
          'For a circuit, set the numbers for the Bode plot under **Values** in the analysis window.',
          'To change a plot on the drawing, double-click it. You can also right-click it and choose **Plot settings…**.',
          'In the plot settings, you can rename, recolor, show, or hide the curves. You can also add traces from files and add markers.',
          'A simulation needs an input signal. Put an input port or a tone source on the drawing. One is sufficient.',
          'With an input port, choose **Test sine into** the port in **Input**. Then set the amplitude and the frequency in the Plots window.',
          'With a tone source, choose the tone source in **Input**. To set its amplitude, frequency, and phase, double-click it on the drawing.',
          'If a drawing has the two, the tone source always adds its sine. Use this for a disturbance, for example a ripple.',
          'The **Spectrum** view shows the nets of the **Time** view in frequency, with the signal-to-noise ratio (SNDR) and the noise of each net. To change the frequency axis, set **Scale** to **Linear** or **Log**.',
          'In the **Sweep** view, tick the **Nets** and the **Measures**. The plot shows each measure of each net.',
        ],
      },
    ],
    related: ['small-signal', 'signal-flow', 'annotate'],
    keywords: 'plot graph spectrum fft noise floor sndr snr quantization bode zoom pan fit curve read value marker axis sweep tone sine mean average peak to peak rms standard deviation variance',
    doc: 'figures.md',
  },
  {
    id: 'data-plot',
    title: 'Plot data from a file',
    intro: 'A data plot shows columns of a text file on the drawing, for example a simulation export. The design keeps the traces, not the file.',
    steps: [
      'Choose **Data plot…** in the **More** menu and select a CSV or text file. You can also drop the file on the drawing.',
      'Make sure that the editor reads the file correctly. The editor guesses the separator, the decimal sign, and **Rows before the data**. You can change each one.',
      'Under **Columns**, tick the X column and the Y columns to plot. **All** ticks all Y columns. **None** unticks them.',
      'Set the name of each axis, and set its **Scale** to **Linear** or **Log**. Set the name and the color of each trace.',
      'Click **Place** to put the plot on the drawing. To open the settings again later, double-click the plot.',
    ],
    sections: [
      {
        title: 'Good to know',
        items: [
          '**Add file…** adds the traces of a second file to the same plot. You can also drop the file on the plot.',
          '**Replace file…** replaces the traces with the traces of a different file.',
          'In some files, each trace has its own x values, for example two transients with their own time columns. Then tick each X column.',
          'Each Y column uses the nearest X column on its left.',
          'If you cannot tick a box, put the pointer on the box to see the reason. For example, the column contains text, or the plot is full.',
          '**Markers** show numbered points on a trace, with their values.',
          'The plot keeps the zoom that the settings show when you apply them.',
          'The editor plots all rows of the file. For a large file, set **One row in N** to plot one row in N. All traces use the same rows.',
          'A plot has a maximum of 16 traces and 160000 points. If a file has more points, the editor reads one row in N, as **One row in N** shows.',
          'To plot several files together, select or drop them at the same time. The editor reads all files in the same way as the first file. Each trace has the name of its file.',
          'To see one dialog for each file, untick the box below the columns.',
          'Very large or very small axis numbers show an SI prefix, for example 25µ for 2.5·10⁻⁵. All numbers on an axis use the same prefix.',
          'You can also set the **Scale** of each axis of an analysis plot. An update from the analysis keeps the scales. The axes of a root locus are always linear.',
          'A log axis does not show the values at or below zero.',
          '**Add expression** adds a trace from an expression in x, as in a waveform plot.',
          'The arrows next to a trace move it up or down the list. A trace lower in the list is drawn on top. Its legend entry moves with it.',
          'To hide a trace, untick it. The plot keeps the trace, but does not draw it or show it in the legend.',
          'Each trace of an analysis plot has a name and a color. You can change them. An update from the analysis keeps them.',
          'A name can contain math between $ signs. To get the name of the analysis back, clear the name.',
        ],
      },
      {
        title: 'On the drawing',
        items: [
          'To copy or save the traces as a CSV file, right-click the plot and choose **Export data…**.',
          'A new plot shows its traces in color. To show them in black with different dash patterns, right-click the plot and untick **Colored traces**.',
          'In a report, the box of a plot is four fifths of the page guide width. The legend can continue to the edge of the text.',
        ],
      },
      {
        title: 'Subplots',
        items: [
          'To give a trace its own subplot, drag the trace by its handle ⠿ to an edge of the plot. The new subplot is on that side.',
          'To move a trace into a subplot, drop the trace on the middle of the subplot.',
          'When a subplot has no traces, the editor removes it.',
          '**Share x** gives all subplots one x axis, with numbers below the lowest subplot.',
          '**Share y** gives all subplots one y axis, with numbers on the left of the first subplot in each row.',
          'Each subplot has its own scales. In a data plot, each subplot also has its own axis names.',
          'To move a trace with the keyboard, click the trace in the list. Then press Alt and an arrow key. The trace moves into the subplot on that side, or into a new subplot.',
          'The trace stays selected for the next move. To release it, click a different item or press Escape.',
          'Each row and each subplot shows the number of its subplot.',
          'To swap two subplots, drag the number of a subplot onto a different subplot. Each subplot keeps its traces, axes, and zoom.',
          'To swap with the keyboard, press Alt+Shift and an arrow key. The subplot of the selected trace changes places with the subplot on that side.',
          'You can divide all plots into subplots in this way, also analysis plots. A Bode plot shows the magnitude above the phase, with one x axis.',
          'With subplots in rows, the legend entries of each row start level with the top of that row. A long list moves the next list down.',
        ],
      },
    ],
    related: ['plots'],
    keywords: 'data plot csv file column import simulation trace marker subplot pane split share axis stack expression export color black order hide legend',
    doc: 'figures.md',
  },
  {
    id: 'waveform-plot',
    title: 'Illustrate a waveform',
    intro: 'A waveform plot shows expressions in x, for example a sine wave and its samples. Use it to show the shape of a signal. It is a type of data plot, with the same subplots, markers, and files.',
    steps: [
      'Choose **Waveform plot** in the **More** menu. A plot of ``sin(2pi x)`` from 0 to 2 opens with its settings.',
      'Below a trace, type its expression after **y =**. Type the range of x after **x from** and **to**.',
      'To add a trace, click **Add expression**. To draw the expression only at sample points, type the sample period in **period**.',
      'Select how to draw each trace. **Line** connects the points. **Stairs** holds each value until the next one. **Stems** shows samples.',
      'Click **Apply** to draw the plot.',
    ],
    sections: [
      {
        title: 'Example: a sampled and held sine wave',
        items: [
          'Keep the first trace, ``sin(2pi x)`` from 0 to 2. Draw it as **Line**. Give it the name ``input``.',
          'Add the expression ``sin(2pi x)``. Type ``0.125`` in **period**, and draw it as **Stems**. Give it the name ``samples``. This shows eight samples in each period.',
          'Add the same expression with ``0.125`` in **period**. Draw it as **Stairs**, and give it the name ``held``. This is the output of the sample and hold.',
          'Click the held trace and press Alt with the down arrow key. The trace moves to its own subplot. Tick **Share x** to give the two subplots one time axis.',
        ],
      },
      {
        title: 'Expressions',
        items: [
          'An expression uses the arithmetic of the calculator, in ``x`` or ``t``. An example is ``0.5 + 0.4 sin(2pi x)``.',
          'The waveforms ``square(x)``, ``tri(x)``, and ``saw(x)`` have a period of 2π, as ``sin(x)`` has.',
          'The function ``step(x)`` is 1 for x from zero. The function ``ramp(x)`` increases from zero.',
          'Type ``sin(2pi x)`` for one period in each unit of x. Type ``exp(-x) sin(2pi 4 x)`` for an oscillation that decays.',
          'To change an expression or its range later, double-click the plot. The editor then calculates the points again.',
        ],
      },
    ],
    related: ['data-plot', 'plots'],
    keywords: 'waveform illustrate sketch expression sine sinusoid sample hold sampled stairs stems square triangle sawtooth ramp step signal',
    doc: 'figures.md',
  },
  {
    id: 'optimize',
    title: 'Optimize coefficients',
    intro: 'The optimizer finds the best values for the free coefficients of a block diagram. The result must agree with all limits. An example is the least in-band noise of a modulator with a limit on the NTF peak.',
    steps: [
      'Derive the block diagram in the analysis window, in **Signal flow** mode.',
      'Under **Optimize coefficients**, set each coefficient to **Free** or **Fixed**. If a coefficient needs a range, type the range.',
      'To add a goal or a limit, click **Add spec**. An example is an NTF peak below 3.5 dB.',
      'Type the relations between the coefficients under **Constraints**. If the signals must stay in a range, set up the swing test.',
      'Click **Run**. The run window shows the start in gray and the best result in color.',
      'When the run is complete, click **Apply** to use the best coefficients. Click **Revert** to go back to the previous coefficients.',
    ],
    sections: [
      {
        title: 'Good to know',
        items: [
          'If you close the run window, the run continues. The analysis window shows its progress.',
          'To make the free coefficients simple fractions, tick **Make the free coefficients fractions m/n**.',
          'To make each numerator divisible by 2, 4, or a different number, select it in the **m** list.',
        ],
      },
    ],
    related: ['signal-flow'],
    keywords: 'optimize optimizer coefficient search spec goal limit constraint swing modulator ntf',
    doc: 'signal-flow-analysis.md',
  },
  {
    id: 'reference',
    title: 'Show another design beside the drawing',
    intro: 'A reference window shows a different design of the workspace, or a picture, next to the design that you edit. You cannot edit in the window. When the other design is saved, the window shows the change.',
    steps: [
      'Press `Shift+V` to show the reference windows. Select a design in the list in the title of the window.',
      'To zoom, scroll or pinch. To move the view, drag. To zoom to a box, right-drag the box.',
      'Click the swap button to open that design in the editor. The current design then moves into the window.',
      'To show a picture in the window, put the pointer on the window and paste the picture. An example is a figure from a datasheet.',
      'To copy the contents of the window as a picture, click the copy button.',
    ],
    sections: [
      {
        title: 'Good to know',
        items: [
          'Each design saves the windows that it shows.',
          'To see the linked design of a part next to that part, you do not need a window. Select the part and press `o`.',
        ],
      },
    ],
    related: ['link'],
    keywords: 'reference window another design side by side picture datasheet compare',
    doc: 'hierarchy.md',
  },
]);

const RUN = /\*\*(.+?)\*\*|``(.+?)``|`(.+?)`/g;

/** A step or introduction as plain text: its markers dropped. */
export function plainGuideText(text) {
  return text.replace(RUN, (_, control, typed, key) => control ?? typed ?? key);
}

/** A text's runs: plain text, a control (**…**), something to type
 *  (``…``), or a key (`…`). */
export function guideRuns(text) {
  const runs = [];
  let at = 0;
  for (const match of text.matchAll(RUN)) {
    if (match.index > at) runs.push({ kind: 'text', text: text.slice(at, match.index) });
    runs.push(match[1] !== undefined ? { kind: 'control', text: match[1] } : match[2] !== undefined ? { kind: 'typed', text: match[2] } : { kind: 'key', text: match[3] });
    at = match.index + match[0].length;
  }
  if (at < text.length) runs.push({ kind: 'text', text: text.slice(at) });
  return runs;
}

/** The link to a guide's deeper doc, if it has one. */
export function guideDocUrl(guide) {
  return guide.doc ? DOCS + guide.doc : null;
}

/** A guide's reference sections as text: titles, table cells, items. */
function sectionTexts(guide) {
  return (guide.sections || []).flatMap((section) => [section.title, ...(section.rows || []).flat(), ...(section.items || [])]);
}

function searchable(guide) {
  return [guide.title, guide.intro, ...guide.steps, ...sectionTexts(guide), guide.keywords || ''].map(plainGuideText).join(' ').toLowerCase();
}

/** The guides matching each word of the query, those with all the words
 *  in their titles first; an empty query matches each guide, in order. */
export function searchGuides(query, guides = GUIDES) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...guides];
  const found = guides.filter((guide) => {
    const text = searchable(guide);
    return words.every((word) => text.includes(word));
  });
  const inTitle = (guide) => words.every((word) => guide.title.toLowerCase().includes(word));
  return [...found.filter(inTitle), ...found.filter((guide) => !inTitle(guide))];
}
